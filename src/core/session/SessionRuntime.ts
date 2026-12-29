import { smartScaleProfile } from '../../profiles/builtin/smartScaleProfile';
import type { OpenThingProfile, Value } from '../../profiles/schema/openThingSchema';
import { BoundedStreamDemuxer, type Frame } from '../protocol/demux/BoundedStreamDemuxer';
import type { CompiledTxPacket } from '../protocol/template/ProtocolTemplateEngine';
import { FrameStore, RingBuffer } from '../telemetry/RingBuffer';
import { Priority, TxScheduler } from '../transaction/TxScheduler';
import type { ITransportAdapter, TransportConnectOptions, TransportLifecycleState } from '../transport/types';

export interface ItemState {
  reportedValue?: Value;
  draftValue?: Value;
  pendingValue?: Value;
  txStatus: 'idle' | 'pending' | 'synced' | 'error' | 'timeout';
}
type Pending = {
  packet: CompiledTxPacket;
  value?: Value;
  ack: boolean;
  finish: (result: 'ok' | 'error' | 'timeout' | 'cancel') => void;
};
const rates = () => ({ rxBytesPerSec: 0, txBytesPerSec: 0, framesPerSec: 0, samplesPerSec: 0 });
export class SessionRuntime {
  state: TransportLifecycleState = 'disconnected';
  sessionEpoch = 0;
  lastError = '';
  readonly logs = new FrameStore();
  readonly ring: RingBuffer;
  readonly items: Record<string, ItemState> = Object.create(null);
  readonly metrics = { ...rates(), parseErrors: 0, droppedSamples: 0, txQueueDepth: 0 };
  private counts = rates();
  private demux: BoundedStreamDemuxer;
  private scheduler?: TxScheduler;
  private pending?: Pending;
  private unsubscribe: (() => void)[] = [];
  private metricsTimer?: ReturnType<typeof setInterval>;
  private crTimer?: ReturnType<typeof setTimeout>;
  private closing?: Promise<void>;
  private lastSeq?: number;
  constructor(
    readonly transport: ITransportAdapter,
    readonly profile: OpenThingProfile = smartScaleProfile,
    public interFrameDelayMs = 20,
  ) {
    this.ring = new RingBuffer(profile.channels.map((c) => c.id));
    this.demux = new BoundedStreamDemuxer(profile.channels);
    for (const item of [...profile.attributes, ...profile.actions])
      this.items[item.id] = { txStatus: 'idle' };
  }
  private error(error: unknown) {
    this.lastError = error instanceof Error ? error.message : String(error);
    this.logs.push(this.demux.record('event', this.lastError, undefined, undefined, 'error'));
  }
  async connect(options: TransportConnectOptions = {}) {
    if (this.state !== 'disconnected') throw Error('请先断开当前会话');
    const epoch = ++this.sessionEpoch;
    this.state = 'connecting';
    this.lastError = '';
    this.demux.reset();
    this.ring.total = 0;
    this.lastSeq = undefined;
    this.counts = rates();
    Object.assign(this.metrics, rates(), { parseErrors: 0, droppedSamples: 0 });
    for (const item of Object.values(this.items)) {
      item.reportedValue = undefined;
      item.txStatus = 'idle';
    }
    this.scheduler = new TxScheduler((p, signal) => this.transmit(p, signal), this.interFrameDelayMs);
    this.unsubscribe = [
      this.transport.onChunk((c) => {
        if (epoch !== this.sessionEpoch || c.sessionEpoch !== epoch) return;
        this.counts.rxBytesPerSec += c.bytes.length;
        for (const frame of this.demux.push(c.bytes, c.hostRxTimeUs)) this.accept(frame);
        clearTimeout(this.crTimer);
        if (this.demux.pendingCR)
          this.crTimer = setTimeout(() => {
            if (epoch === this.sessionEpoch)
              for (const frame of this.demux.flush(c.hostRxTimeUs)) this.accept(frame);
          }, 30);
      }),
      this.transport.onRecoverableError((e) => {
        if (e.sessionEpoch === this.sessionEpoch) this.error(e.message);
      }),
      this.transport.onStateChange((s) => {
        if (epoch === this.sessionEpoch && s === 'fault') {
          this.stop();
          this.state = 'fault';
        }
      }),
    ];
    try {
      await this.transport.connect({ ...options, sessionEpoch: epoch });
      if (epoch !== this.sessionEpoch) throw Error('连接中断');
      this.state = 'connected';
      this.logs.push(this.demux.record('event', this.transport.label + ' 已连接'));
      let last = performance.now();
      this.metricsTimer = setInterval(() => {
        const now = performance.now();
        for (const k of Object.keys(this.counts) as (keyof typeof this.counts)[]) {
          this.metrics[k] = Math.round((this.counts[k] * 1000) / (now - last));
        }
        this.counts = rates();
        last = now;
      }, 1000);
    } catch (error) {
      this.error(error);
      if (epoch === this.sessionEpoch) {
        this.stop();
        try {
          await this.transport.disconnect();
          this.state = 'disconnected';
        } catch {
          this.state = 'fault';
        }
      }
      throw error;
    }
  }
  private stop() {
    this.sessionEpoch++;
    this.scheduler?.cancel();
    this.pending?.finish('cancel');
    this.unsubscribe.splice(0).forEach((fn) => fn());
    clearInterval(this.metricsTimer);
    clearTimeout(this.crTimer);
    for (const item of Object.values(this.items)) {
      item.pendingValue = undefined;
      if (item.txStatus === 'pending') item.txStatus = 'idle';
    }
    Object.assign(this.metrics, rates(), { txQueueDepth: 0 });
  }
  disconnect() {
    if (this.closing) return this.closing;
    if (this.state === 'disconnected') return Promise.resolve();
    if (this.state === 'connecting') return Promise.reject(Error('正在连接'));
    this.state = 'closing';
    this.stop();
    this.closing = this.transport
      .disconnect()
      .then(
        () => {
          this.state = 'disconnected';
          this.logs.push(this.demux.record('event', '连接已断开'));
        },
        (error) => {
          this.state = 'fault';
          this.error(error);
          throw error;
        },
      )
      .finally(() => {
        this.closing = undefined;
      });
    return this.closing;
  }
  private report(id: string, value: Value) {
    const item = this.items[id];
    if (!item) return;
    item.reportedValue = value;
    if (item.txStatus !== 'pending') item.txStatus = 'synced';
  }
  private accept(frame: Frame) {
    const tx = this.pending?.packet;
    if (
      tx &&
      tx.previewText !== tx.redactedPreviewText &&
      frame.text === tx.previewText.replace(/[\r\n\0]+$/, '')
    ) {
      frame.text = tx.redactedPreviewText.trimEnd();
      frame.rawBytes = new TextEncoder().encode(tx.redactedPreviewText);
      delete frame.value;
    }
    this.logs.push(frame);
    this.counts.framesPerSec++;
    if (frame.parseError) this.metrics.parseErrors++;
    if (frame.samples) {
      if (frame.seq != null) {
        if (this.lastSeq != null && frame.seq > this.lastSeq + 1)
          this.metrics.droppedSamples += frame.seq - this.lastSeq - 1;
        this.lastSeq = frame.seq;
      }
      this.ring.push(frame.timestampUs, frame.samples);
      this.counts.samplesPerSec++;
      for (const c of this.profile.channels) {
        const n = frame.samples[c.id];
        if (c.attributeId && n != null) this.report(c.attributeId, n);
      }
      return;
    }
    const p = this.pending;
    if (frame.seq != null && p && frame.seq !== p.packet.seq) return;
    if (!p || (frame.id && frame.id !== p.packet.id)) {
      if (frame.id && frame.value != null && frame.ack !== false) this.report(frame.id, frame.value);
      return;
    }
    if (p.packet.seq !== frame.seq) return;
    if (frame.ack === false) {
      p.finish('error');
      return;
    }
    if (frame.id && frame.value != null) p.value = frame.value;
    if (frame.ack) p.ack = true;
    const completion = this.lookup(p.packet.id!).transaction.completion;
    if ((p.ack || completion === 'value-only') && (p.value != null || completion === 'ack-only')) {
      if (p.value != null) this.report(p.packet.id!, p.value);
      p.finish('ok');
    }
  }
  private lookup(id: string) {
    const item =
      this.profile.attributes.find((a) => a.id === id) ?? this.profile.actions.find((a) => a.id === id);
    if (!item) throw Error('未知指令 ' + id);
    return item;
  }
  clearTelemetry() {
    this.ring.clear();
  }
  clearLogs() {
    this.logs.clear();
  }
  send(
    packet: CompiledTxPacket,
    priority = packet.operation === 'get' ? Priority.Get : packet.id ? Priority.Explicit : Priority.Terminal,
  ) {
    if (!this.scheduler || this.state !== 'connected') return Promise.reject(Error('请先连接设备'));
    const scheduler = this.scheduler;
    scheduler.interFrameDelayMs = this.interFrameDelayMs;
    const sent = scheduler.enqueue(packet, priority);
    this.metrics.txQueueDepth = scheduler.depth;
    return sent.finally(() => {
      if (scheduler === this.scheduler) this.metrics.txQueueDepth = scheduler.depth;
    });
  }
  private async transmit(packet: CompiledTxPacket, signal: AbortSignal) {
    const item = packet.id ? this.items[packet.id] : undefined;
    const policy = packet.id ? this.lookup(packet.id).transaction : undefined;
    const retries = policy?.idempotent ? policy.retry : 0;
    for (let attempt = 0; attempt <= retries; attempt++) {
      signal.throwIfAborted();
      this.metrics.txQueueDepth = this.scheduler!.depth;
      if (item) {
        item.pendingValue = packet.pendingValue;
        item.txStatus = 'pending';
      }
      // Arm before write: loopback devices can respond synchronously.
      const response = policy
        ? new Promise<'ok' | 'error' | 'timeout' | 'cancel'>((resolve) => {
            const timer = setTimeout(() => finish('timeout'), policy.timeoutMs);
            const finish: Pending['finish'] = (result) => {
              clearTimeout(timer);
              if (this.pending?.finish === finish) this.pending = undefined;
              resolve(result);
            };
            this.pending = { packet, finish, ack: false };
          })
        : undefined;
      const bytes = packet.bytes;
      const safe = packet.redactedPreviewText;
      this.logs.push(this.demux.record('tx', safe, safe === packet.previewText ? bytes : undefined));
      try {
        await this.transport.write(bytes, signal);
        signal.throwIfAborted();
        this.counts.txBytesPerSec += bytes.length;
      } catch (error) {
        if (!signal.aborted) {
          this.pending?.finish('error');
          if (item) {
            item.txStatus = 'error';
            item.pendingValue = undefined;
          }
        }
        throw error;
      }
      if (!response || !item) return;
      const result = await response;
      signal.throwIfAborted();
      item.pendingValue = undefined;
      if (result === 'ok') {
        item.txStatus = 'synced';
        return;
      }
      item.txStatus = result === 'timeout' ? 'timeout' : 'error';
      if (result === 'timeout' && packet.seq === undefined) await new Promise((r) => setTimeout(r, 150));
      if (result !== 'timeout' || attempt === retries)
        throw Error(packet.id + (result === 'timeout' ? ' 响应超时' : ' 执行失败'));
    }
  }
}
