import { CustomExtractorEngine, defaultRules } from '../extractor/CustomExtractorEngine';
import { ImprovClient } from '../../features/esp/ImprovClient';
import { encodeImprov } from '../../features/esp/ImprovCodec';
import type { RecordType } from '../recording/SegmentedCapture';
import { ProtocolTemplateEngine } from '../protocol/template/ProtocolTemplateEngine';
import type { Operation } from '../../profiles/schema/openThingSchema';
import { MemoryBudgetManager } from '../telemetry/MemoryBudgetManager';
import { SessionRecorder } from '../recording/SessionRecorder';
import { PipelineBridge } from '../../workers/PipelineBridge';
import type { FloatBatch } from '../protocol/demux/vofa';
import { TextCodec } from '../protocol/encoding/textCodec';
import { SmartScaleSimulatorTransport } from '../transport/simulator/SmartScaleSimulatorTransport';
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
const rates = () => ({ rxBytesPerSec: 0, txBytesPerSec: 0, framesPerSec: 0, samplesPerSec: 0, renderFps: 0 });
export class SessionRuntime {
  state: TransportLifecycleState = 'disconnected';
  sessionEpoch = 0;
  readonly extractor = new CustomExtractorEngine(defaultRules);
  rxBytes = 0;
  txBytes = 0;
  resetByteCounts() {
    this.rxBytes = this.txBytes = 0;
  }
  private cycle?: AbortController;
  get cycling() {
    return !!this.cycle;
  }
  stopCycle() {
    this.cycle?.abort();
    this.cycle = undefined;
  }
  startCycle(ms: number, compile: () => CompiledTxPacket) {
    this.stopCycle();
    if (!Number.isInteger(ms) || ms < 10 || ms > 60000) throw Error('定时发送间隔应为 10–60000 ms');
    if (this.state !== 'connected' || this.readOnly || this.flashing) throw Error('当前端口不可发送');
    compile();
    const controller = new AbortController();
    this.cycle = controller;
    const { signal } = controller;
    let busy = false;
    const timer = setInterval(async () => {
      if (busy || signal.aborted) return;
      busy = true;
      try {
        await this.send(compile(), Priority.Terminal, signal);
      } catch (error) {
        if (!signal.aborted) {
          this.stopCycle();
          this.error(error);
        }
      } finally {
        busy = false;
      }
    }, ms);
    signal.addEventListener('abort', () => clearInterval(timer), { once: true });
  }
  readonly improv = new ImprovClient(async (rpc) => {
    if (!this.profile.enabledDemuxers.includes('improv-serial')) throw Error('请先启用 Improv Serial');
    const bytes = Uint8Array.of(...encodeImprov(3, rpc), 10);
    return this.send({
      bytes,
      byteLength: bytes.length,
      previewText: '',
      redactedPreviewText: '[Improv] RPC ' + rpc[0],
      hexPreview: '',
    });
  });
  private onImprov: BoundedStreamDemuxer['onImprov'] = (packet) => {
    if (packet) this.improv.receive(packet);
    else this.counters.crcErrors++;
  };
  scopeBackend: 'WebGL2' | 'Canvas2D' = 'Canvas2D';
  get usingSharedMemory() {
    return !!this.pipeline?.usingSharedMemory;
  }
  rendered() {
    this.counts.renderFps++;
  }
  private latencies: number[] = [];
  private commandSeq = 1000000000;
  compile(id: string, operation: Operation, value?: Value) {
    const { dialect, templates, eol, encoding } = this.profile;
    return new ProtocolTemplateEngine().compile({
      item: this.lookup(id),
      operation,
      value,
      dialect,
      templates: templates?.[dialect],
      eol,
      encoding,
      seq: ++this.commandSeq,
    });
  }
  async command(id: string, operation: Operation, value?: Value, signal?: AbortSignal) {
    await this.send(this.compile(id, operation, value), undefined, signal);
    return this.items[id]?.reportedValue;
  }
  flashing = false;
  private pollingConfig?: { interval: number; compile: (id: string) => CompiledTxPacket };
  private savedPoll?: typeof this.pollingConfig;
  lastError = '';
  readonly logs: FrameStore;
  readonly budget: MemoryBudgetManager;
  readonly recorder: SessionRecorder;
  private pipeline?: PipelineBridge;
  private pool?: RingBuffer;
  private snapshotBytes = 0;
  private pollTimer?: ReturnType<typeof setInterval>;
  private lateAckAt = 0;
  get ring() {
    return (this.pool ??= new RingBuffer(
      this.profile.channels.map((c) => c.id),
      this.budget.capacity,
    ));
  }
  get usingWorker() {
    return !!this.pipeline?.usingWorker;
  }
  get readOnly() {
    return (
      this.transport.readOnly ||
      this.transport.kind === 'replay' ||
      this.profile.enabledDemuxers.includes('justfloat')
    );
  }
  get polling() {
    return this.pollTimer != null;
  }
  freeze(paused: boolean) {
    this.snapshotBytes = paused ? this.ring.byteLength + this.extractor.traceBytes : 0;
    return paused ? this.ring.snapshot() : null;
  }
  release() {
    if (this.state !== 'disconnected') throw Error('请先断开设备');
    this.pool = undefined;
    this.logs.clear();
    this.snapshotBytes = 0;
  }
  setPolling(interval: number, compile?: (id: string) => CompiledTxPacket) {
    clearInterval(this.pollTimer);
    this.pollTimer = undefined;
    this.pollingConfig = undefined;
    if (!compile || this.readOnly || this.state !== 'connected') return;
    const items = this.profile.attributes.filter((a) => a.access.includes('get'));
    if (!items.length) return;
    this.pollingConfig = { interval, compile };
    let i = 0;
    this.pollTimer = setInterval(
      () => {
        try {
          const packet = compile(items[i++ % items.length]!.id);
          void this.send(packet, Priority.Background).catch((e) => {
            if (this.polling) this.error(e);
          });
        } catch (e) {
          this.error(e);
        }
      },
      Math.min(10000, Math.max(250, interval || 250)),
    );
  }
  readonly items: Record<string, ItemState> = Object.create(null);
  private counters = {
    ...rates(),
    crcErrors: 0,
    ackLatencyP95Ms: 0,
    parseErrors: 0,
    droppedSamples: 0,
    txQueueDepth: 0,
  };
  get metrics() {
    return Object.assign(this.counters, {
      recordingBacklogBytes: this.recorder.backlogBytes,
      memoryBudgetLimitBytes: this.budget.limitBytes,
      memoryBudgetUsedBytes:
        (this.pool?.byteLength ?? 0) +
        this.extractor.traceBytes +
        this.snapshotBytes +
        this.logs.byteLength +
        this.recorder.usedBytes +
        this.recorder.backlogBytes +
        (this.pipeline?.queuedBytes ?? 0),
    });
  }
  private counts = rates();
  private demux: BoundedStreamDemuxer;
  private scheduler?: TxScheduler;
  private pending?: Pending;
  private unsubscribe: (() => void)[] = [];
  private metricsTimer?: ReturnType<typeof setInterval>;
  private crTimer?: ReturnType<typeof setTimeout>;
  private closing?: Promise<void>;
  private lastSeq?: number;
  private deviceOrigin?: number;
  private lastDeviceTime?: number;
  constructor(
    readonly transport: ITransportAdapter,
    public profile: OpenThingProfile = smartScaleProfile,
    public interFrameDelayMs = 20,
    budgetSlots = 1,
  ) {
    this.budget = new MemoryBudgetManager(profile.channels.length, undefined, budgetSlots);
    this.logs = new FrameStore(20000, this.budget.logBytes, true);
    this.recorder = new SessionRecorder(this.budget.recordingBytes, () => this.sessionEpoch);
    this.demux = new BoundedStreamDemuxer(profile);
    this.demux.onImprov = this.onImprov;
    for (const item of [...profile.attributes, ...profile.actions])
      this.items[item.id] = { txStatus: 'idle' };
  }
  configure(profile: OpenThingProfile) {
    if (profile.channels !== this.profile.channels) throw Error('通道变更需要新会话');
    const reset =
      this.profile.encoding !== profile.encoding || this.profile.enabledDemuxers !== profile.enabledDemuxers;
    if (reset) {
      this.demux = new BoundedStreamDemuxer(profile);
      this.demux.onImprov = this.onImprov;
      this.logs.clear();
    } else if (profile.attributes !== this.profile.attributes || profile.actions !== this.profile.actions)
      this.demux.setRules(profile);
    this.profile = profile;
    if (this.transport instanceof SmartScaleSimulatorTransport) {
      this.transport.codec = new TextCodec(profile.encoding);
      this.transport.highSpeed = profile.enabledDemuxers.includes('justfloat');
      this.transport.fireWater = profile.enabledDemuxers.includes('firewater');
    }
  }
  timeline(type: RecordType, text: string) {
    this.log(this.demux.record('event', text), type);
  }
  private log(frame: Frame, type: RecordType = frame.direction) {
    this.logs.push(frame);
    if (
      frame.direction === 'event' ||
      (frame.direction === 'rx' && this.recorder.capture?.mode === 'redacted')
    ) {
      this.recorder.record(
        {
          timestampUs: frame.timestampUs,
          direction: frame.direction,
          bytes: frame.rawBytes,
        },
        type,
      );
    }
  }
  private acceptBatch({ values, errors }: FloatBatch, time: number) {
    const stride = this.profile.justFloatChannels ?? 4;
    const n = values.length / stride;
    this.counters.parseErrors += errors;
    if (!n) return;
    // Keep a single representative frame per transfer in the terminal.
    const bytes = new Uint8Array((stride + 1) * 4),
      view = new DataView(bytes.buffer);
    for (let i = 0; i < stride; i++) view.setFloat32(i * 4, values[values.length - stride + i]!, true);
    view.setFloat32(stride * 4, Infinity, true);
    const summary = this.demux.record(
      'rx',
      'JustFloat × ' + n + ' · ' + values.subarray(-stride).join(', '),
      bytes.slice(),
      time,
      'telemetry',
    );
    this.logs.push(summary);
    this.ring.pushBatch(time, values, stride, 20, summary.frameId);
    // JustFloat has explicit framing. Only materialize individual byte views
    // when a binary rule is active, preserving the batched high-rate path.
    if (Array.from(this.extractor.points.values()).some((p) => p.rule.mode === 'binary-offset')) {
      for (let i = 0; i < n; i++) {
        for (let j = 0; j < stride; j++) view.setFloat32(4 * j, values[i * stride + j]!, true);
        this.extractor.processBytes(bytes, this.ring.time(this.ring.total - n + i), summary.frameId);
      }
    }
    this.counts.samplesPerSec += n;
    this.counts.framesPerSec += n;
    const latest = this.ring.total - 1;
    this.profile.channels.forEach((c, i) => {
      const v = this.ring.get(latest, i);
      if (c.attributeId && v !== undefined) this.report(c.attributeId, v);
    });
  }
  private error(error: unknown) {
    this.lastError = error instanceof Error ? error.message : String(error);
    this.log(this.demux.record('event', this.lastError, undefined, undefined, 'error'));
  }
  async quiesceForFlash() {
    if (this.flashing || this.state !== 'connected') throw Error('端口未就绪');
    this.flashing = true;
    this.savedPoll = this.pollingConfig;
    this.state = 'closing';
    this.stop();
    try {
      if (this.transport.detachNativePort) return await this.transport.detachNativePort();
      await this.transport.disconnect();
      return null;
    } catch (e) {
      this.flashing = false;
      this.state = 'fault';
      throw e;
    }
  }
  endFlashRecovery() {
    if (!this.flashing || this.state !== 'fault') throw Error('设备仍在使用中');
    this.savedPoll = undefined;
    this.flashing = false;
    this.recorder.stop();
  }
  async restoreMonitoring(options: TransportConnectOptions, port: SerialPort | null) {
    if (!this.flashing) throw Error('没有烧录任务');
    this.state = 'disconnected';
    try {
      await this.open(options, port);
      this.flashing = false;
      if (this.savedPoll) this.setPolling(this.savedPoll.interval, this.savedPoll.compile);
      this.savedPoll = undefined;
    } catch (e) {
      this.state = 'fault';
      throw e;
    }
  }
  async connect(options: TransportConnectOptions = {}) {
    if (this.flashing) throw Error('烧录独占中');
    return this.open(options, null);
  }
  private async open(options: TransportConnectOptions, port: SerialPort | null) {
    if (this.state !== 'disconnected') throw Error('请先断开当前会话');
    const epoch = ++this.sessionEpoch;
    this.state = 'connecting';
    this.lastError = '';
    this.configure(this.profile);
    this.demux.reset();
    this.lateAckAt = 0;
    if (this.profile.enabledDemuxers.includes('justfloat')) {
      this.pipeline = new PipelineBridge(
        this.profile.justFloatChannels ?? 4,
        (batch, time) => {
          if (epoch === this.sessionEpoch) this.acceptBatch(batch, time);
        },
        (n) => {
          this.counters.droppedSamples += n;
          if (this.recorder.active) this.timeline('drop', '采样丢弃 × ' + n);
        },
      );
    }
    this.ring.total = 0;
    this.extractor.reset();
    this.lastSeq = this.deviceOrigin = this.lastDeviceTime = undefined;
    this.counts = rates();
    this.latencies = [];
    Object.assign(this.counters, rates(), {
      parseErrors: 0,
      droppedSamples: 0,
      crcErrors: 0,
      ackLatencyP95Ms: 0,
    });
    for (const item of Object.values(this.items)) {
      item.reportedValue = undefined;
      item.txStatus = 'idle';
    }
    this.scheduler = new TxScheduler((p, signal) => this.transmit(p, signal), this.interFrameDelayMs);
    this.unsubscribe = [
      this.transport.onChunk((c) => {
        if (epoch !== this.sessionEpoch || c.sessionEpoch !== epoch) return;
        this.counts.rxBytesPerSec += c.bytes.length;
        this.rxBytes += c.bytes.length;
        if (this.pipeline || this.recorder.capture?.mode === 'raw')
          this.recorder.record({ direction: 'rx', timestampUs: c.hostRxTimeUs, bytes: c.bytes });
        if (this.pipeline) return this.pipeline.push(c.bytes, c.hostRxTimeUs);
        this.extractor.processBytes(c.bytes, c.hostRxTimeUs);
        this.demux.pendingId = this.pending?.packet.id;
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
      if (port) await this.transport.reattachNativePort!(port, { ...options, sessionEpoch: epoch });
      else await this.transport.connect({ ...options, sessionEpoch: epoch });
      if (epoch !== this.sessionEpoch) throw Error('连接中断');
      this.state = 'connected';
      this.timeline('connect', this.transport.label + ' 已连接');
      if (options.baudRate && this.recorder.active) this.timeline('baud', options.baudRate + ' baud');
      let last = performance.now();
      this.metricsTimer = setInterval(() => {
        const now = performance.now();
        for (const k of Object.keys(this.counts) as (keyof typeof this.counts)[]) {
          this.counters[k] = Math.round((this.counts[k] * 1000) / (now - last));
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
    this.stopCycle();
    this.improv.reset();
    this.pipeline?.close();
    this.pipeline = undefined;
    this.setPolling(0);
    this.scheduler?.cancel();
    this.pending?.finish('cancel');
    this.unsubscribe.splice(0).forEach((fn) => fn());
    clearInterval(this.metricsTimer);
    clearTimeout(this.crTimer);
    for (const item of Object.values(this.items)) {
      item.pendingValue = undefined;
      if (item.txStatus === 'pending') item.txStatus = 'idle';
    }
    Object.assign(this.counters, rates(), { txQueueDepth: 0 });
  }
  disconnect() {
    if (this.flashing) return Promise.reject(Error('烧录独占中'));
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
          this.timeline('disconnect', '连接已断开');
          this.recorder.stop();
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
    this.log(frame);
    this.counts.framesPerSec++;
    if (frame.parseError) this.counters.parseErrors++;
    if (frame.direction === 'rx' && !frame.samples)
      this.extractor.processLine(frame.text, frame.timestampUs, frame.frameId);
    if (frame.samples) {
      if (frame.seq != null) {
        if (this.lastSeq != null && frame.seq > this.lastSeq + 1)
          this.counters.droppedSamples += frame.seq - this.lastSeq - 1;
        this.lastSeq = frame.seq;
      }
      // Anchor the device clock to the host timeline, preserving uniform
      // device sample intervals even when one USB transfer contains a burst.
      const device = frame.deviceTimeUs;
      const prev = this.ring.length ? this.ring.time(this.ring.total - 1) : 0;
      let sampleTime = frame.timestampUs;
      if (device != null) {
        if (this.deviceOrigin == null || this.lastDeviceTime == null || device < this.lastDeviceTime)
          this.deviceOrigin = Math.max(prev, sampleTime) - device;
        sampleTime = this.deviceOrigin + device;
      }
      this.lastDeviceTime = device;
      sampleTime = Math.max(prev, sampleTime);
      this.extractor.processLine(frame.text, sampleTime, frame.frameId);
      this.ring.push(sampleTime, frame.samples, frame.frameId);
      this.counts.samplesPerSec++;
      for (const c of this.profile.channels) {
        const n = frame.samples[c.id];
        if (c.attributeId && n != null) this.report(c.attributeId, n);
      }
      return;
    }
    if (frame.unsolicited) {
      if (frame.id && frame.value != null) this.report(frame.id, frame.value);
      return;
    }
    if (this.lateAckAt && frame.ack !== undefined && frame.seq === undefined)
      this.lateAckAt = performance.now();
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
    for (const p of this.extractor.points.values()) p.trace?.clear();
  }
  clearLogs() {
    this.logs.clear();
  }
  send(
    packet: CompiledTxPacket,
    priority = packet.operation === 'get' ? Priority.Get : packet.id ? Priority.Explicit : Priority.Terminal,
    signal?: AbortSignal,
  ) {
    if (this.flashing) return Promise.reject(Error('烧录独占中'));
    if (this.readOnly) return Promise.reject(Error('当前模式只读，禁止发送'));
    if (!this.scheduler || this.state !== 'connected') return Promise.reject(Error('请先连接设备'));
    const scheduler = this.scheduler;
    scheduler.interFrameDelayMs = this.interFrameDelayMs;
    const sent = scheduler.enqueue(packet, priority, signal);
    this.counters.txQueueDepth = scheduler.depth;
    return sent.finally(() => {
      if (scheduler === this.scheduler) this.counters.txQueueDepth = scheduler.depth;
    });
  }
  forward(bytes: Uint8Array, signal: AbortSignal) {
    // A raw transfer may include partial credentials. Only raw captures retain the payload.
    const label = '透明桥接 · ' + bytes.length + ' B';
    return this.send(
      {
        bytes,
        byteLength: bytes.length,
        previewText: '',
        redactedPreviewText: label,
        hexPreview: '',
      },
      Priority.Terminal,
      signal,
    );
  }
  private async transmit(packet: CompiledTxPacket, signal: AbortSignal) {
    const item = packet.id ? this.items[packet.id] : undefined;
    const policy = packet.id ? this.lookup(packet.id).transaction : undefined;
    const retries = policy?.idempotent ? policy.retry : 0;
    for (let attempt = 0; attempt <= retries; attempt++) {
      signal.throwIfAborted();
      this.counters.txQueueDepth = this.scheduler!.depth;
      if (item) {
        item.pendingValue = packet.pendingValue;
        item.txStatus = 'pending';
      }
      // Arm before write: loopback devices can respond synchronously.
      const sentAt = performance.now();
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
      const frame = this.demux.record('tx', safe, safe === packet.previewText ? bytes : undefined);
      this.logs.push(frame);
      this.recorder.record({
        direction: 'tx',
        timestampUs: frame.timestampUs,
        bytes: this.recorder.capture?.mode === 'raw' ? bytes : frame.rawBytes,
      });
      try {
        await this.transport.write(bytes, signal);
        this.txBytes += bytes.length;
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
        this.latencies.push(performance.now() - sentAt);
        if (this.latencies.length > 128) this.latencies.shift();
        this.counters.ackLatencyP95Ms = this.latencies.slice().sort((a, b) => a - b)[
          Math.ceil(this.latencies.length * 0.95) - 1
        ]!;
        item.txStatus = 'synced';
        return;
      }
      item.txStatus = result === 'timeout' ? 'timeout' : 'error';
      if (result === 'timeout' && packet.seq === undefined) {
        this.lateAckAt = performance.now();
        const deadline = this.lateAckAt + 1000;
        while (!signal.aborted) {
          const wait = Math.min(deadline, this.lateAckAt + 150) - performance.now();
          if (wait <= 0) break;
          await new Promise<void>((resolve) => {
            const done = () => {
              clearTimeout(timer);
              signal.removeEventListener('abort', done);
              resolve();
            };
            const timer = setTimeout(done, Math.ceil(wait));
            signal.addEventListener('abort', done, { once: true });
          });
        }
        this.lateAckAt = 0;
      }
      if (result !== 'timeout' || attempt === retries)
        throw Error(packet.id + (result === 'timeout' ? ' 响应超时' : ' 执行失败'));
    }
  }
}
