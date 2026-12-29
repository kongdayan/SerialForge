import type { SessionRuntime, PublishedSamples } from '../session/SessionRuntime';
import type { Frame } from '../protocol/demux/BoundedStreamDemuxer';
import { nowUs } from '../transport/types';
import { scrubTerminalLine } from './TailcatRedactor';
import {
  createTailcatBackend,
  type BackendEvent,
  type ITailcatTransportBackend,
  type ListenerInfo,
} from './TailcatWorkerClient';
import {
  FrameType as F,
  MAX_TAILCAT_FRAME_BYTES,
  PROTOCOL,
  VIEWER_ALLOWED_TYPES,
  WINDOW_BYTES,
  TailcatFrameReader,
  encodeFrame,
  consumesCredit,
  type TailcatDisclosure,
  type TailcatTextFrame,
  type TailcatGapFrame,
  type TailcatMetricsFrame,
} from './TailcatProtocol';

export const defaultDisclosure: TailcatDisclosure = {
  metrics: true,
  waveforms: true,
  sanitizedTerminal: false,
};
export type Duration = 10 | 30 | 60;
export interface ShareOptions {
  slotIndex: number;
  runtime: SessionRuntime;
  disclosure?: TailcatDisclosure;
  duration?: Duration;
}
type Sample = { time: number; values: Float32Array };
type Line = TailcatTextFrame['records'][number];
type Packet = { bytes: Uint8Array; seq?: number; records?: number; samples?: number };
class Viewer {
  reader = new TailcatFrameReader(VIEWER_ALLOWED_TYPES);
  ready = false;
  sent = 0;
  credits = 0;
  lastSeen = Date.now();
  lastPing = Date.now();
  queue: Packet[] = [];
  queued = 0;
  writing = false;
  gap?: TailcatGapFrame;
  gapReady = false;
  constructor(
    readonly id: number,
    readonly peer: string,
  ) {}
}

class TailcatShareHost {
  readonly maxViewers = 3;
  readonly viewers = new Map<number, Viewer>();
  readonly slotIndex: number;
  readonly runtime: SessionRuntime;
  readonly transportLabel: string;
  readonly boundEpoch: number;
  readonly shareGeneration = crypto.randomUUID();
  readonly duration: Duration;
  disclosure: TailcatDisclosure;
  revision = 1;
  txBytes = 0;
  expiresAtMs = 0;
  stage: 'loading' | 'listening' | 'active' | 'stopped' = 'loading';
  listener?: ListenerInfo;
  private backend?: ITailcatTransportBackend;
  private cleanup: (() => void)[] = [];
  private seq = 0;
  private lines: Line[] = [];
  private samples: Sample[] = [];
  private pendingLines: Line[] = [];
  private pendingSamples: Sample[] = [];
  private lastTime = -Infinity;
  private latest?: TailcatMetricsFrame;
  private metricsAt = 0;
  private metadata = '';
  constructor(options: ShareOptions) {
    const { slotIndex, runtime, duration = 30 } = options;
    if (!Number.isInteger(slotIndex) || slotIndex < 0 || slotIndex > 3 || ![10, 30, 60].includes(duration))
      throw Error('无效的分享设置');
    this.slotIndex = slotIndex;
    this.duration = duration;
    this.runtime = runtime;
    this.transportLabel = runtime.transport.label;
    this.boundEpoch = runtime.sessionEpoch;
    this.disclosure = { ...(options.disclosure ?? defaultDisclosure) };
  }
  get online() {
    return Array.from(this.viewers.values()).filter((v) => v.ready).length;
  }
  get url() {
    return this.listener ? location.origin + location.pathname + '#tc=' + this.listener.addr : '';
  }
  async start() {
    this.cleanup.push(this.runtime.onSourceReset(() => this.stopShare('source-reset')));
    // A lock also excludes a second host in another same-origin tab.
    if (globalThis.navigator?.locks) {
      await new Promise<void>((resolve, reject) => {
        void navigator.locks
          .request('serialforge-tailcat-host', { ifAvailable: true }, (lock) => {
            if (!lock) throw Error('其他标签页正在分享');
            if (this.stage === 'stopped') return resolve();
            return new Promise<void>((release) => {
              this.cleanup.push(release);
              resolve();
            });
          })
          .catch(reject);
      });
      if (this.stage === 'stopped') return;
    }
    const backend = (this.backend = createTailcatBackend((e) => this.event(e)));
    await backend.init();
    if (!this.backend) return;
    this.stage = 'listening';
    const info = await backend.listen(this.maxViewers);
    if (!this.backend) return;
    this.listener = info;
    this.expiresAtMs = Date.now() + this.duration * 60000;
    this.stage = 'active';
    this.metadata = JSON.stringify(this.config());
    const timer = setInterval(() => this.publish(() => this.tick()), 50);
    this.cleanup.push(
      () => clearInterval(timer),
      this.runtime.onPublishedFrame((frame) => this.publish(() => this.line(frame))),
      this.runtime.onPublishedSamples((batch) => this.publish(() => this.batch(batch))),
    );
    this.tick();
  }
  // A malformed local profile or out-of-range device clock must never
  // interrupt the serial receive loop or leave an unserviceable link live.
  private publish(fn: () => void) {
    try {
      fn();
    } catch {
      this.stopShare('数据超出分享协议范围');
    }
  }
  private valid() {
    if (this.stage !== 'active') return false;
    if (this.runtime.sessionEpoch !== this.boundEpoch) this.stopShare('source-reset');
    else if (Date.now() >= this.expiresAtMs) this.stopShare('分享已到期');
    else return true;
    return false;
  }
  private config() {
    const { expiresAtMs, disclosure } = this;
    const channels = disclosure.waveforms
      ? this.runtime.profile.channels.slice(0, 16).map(({ id, name, unit, precision, color }, i) => ({
          id: id.length <= 80 ? id : 'channel-' + i,
          name: name.slice(0, 80),
          unit: unit.slice(0, 80),
          precision,
          color: /^[a-zA-Z0-9#_-]{1,32}$/.test(color) ? color : 'cyan',
        }))
      : [];
    const metricSchema = disclosure.metrics
      ? Array.from(this.runtime.extractor.points.values(), ({ rule: r }, i) => ({
          id: r.id.length <= 80 ? r.id : 'point-' + i,
          name: r.name.slice(0, 80),
          unit: (r.unit ?? '').slice(0, 80),
          precision: r.precision ?? 2,
          summary: {
            'json-path': 'JSON',
            prefix: '前缀',
            'binary-offset': '二进制',
            pattern: '文本匹配',
            'csv-column': '分列',
          }[r.mode],
          color: channels[i]?.color ?? 'cyan',
        }))
      : [];
    return { expiresAtMs, disclosure, channels, metricSchema };
  }
  setDisclosure(next: TailcatDisclosure) {
    if (!this.valid()) return;
    this.disclosure = { ...next };
    this.publish(() => this.reconfigure());
  }
  private reconfigure() {
    if (++this.revision > 65535) return this.stopShare('配置版本已达上限');
    this.latest = undefined;
    this.metricsAt = 0;
    this.pendingLines = [];
    this.pendingSamples = [];
    if (!this.disclosure.sanitizedTerminal) this.lines = [];
    if (!this.disclosure.waveforms) {
      this.samples = [];
      this.lastTime = -Infinity;
    }
    const config = this.config();
    this.metadata = JSON.stringify(config);
    const bytes = encodeFrame(F.CONFIG, {
      ...config,
      rev: this.revision,
      effectiveSeq: this.seq + 1,
      clearHistory: true,
    });
    for (const v of this.viewers.values()) {
      if (!v.ready) continue;
      // Invalidate every unsent packet from the previous policy before CONFIG.
      for (const p of v.queue)
        if (consumesCredit(p.bytes[2]!)) v.credits = Math.min(WINDOW_BYTES, v.credits + p.bytes.length);
      v.queue = [];
      v.queued = 0;
      v.gapReady = false;
      v.gap = undefined;
      this.enqueue(v, { bytes });
    }
  }
  private line(frame: Frame) {
    if (!this.disclosure.sanitizedTerminal || !this.valid()) return;
    const { frameId, timestampUs, direction, kind } = frame;
    const line: Line = {
      frameId,
      timestampUs,
      direction,
      kind: kind === 'ack' ? 'log' : direction === 'event' && kind !== 'error' ? 'event' : kind,
      text: scrubTerminalLine(frame.text).slice(0, 8192),
    };
    this.pendingLines.push(line);
    if (this.pendingLines.length >= 64) this.flushLines();
  }
  private batch({ baseTimeUs, stepTimeUs, stride, values }: PublishedSamples) {
    if (!this.disclosure.waveforms || !this.valid()) return;
    const width = Math.min(16, this.runtime.profile.channels.length);
    for (let j = 0; j < values.length / stride; j++) {
      const time = baseTimeUs + j * stepTimeUs;
      if (time - this.lastTime < 1000) continue;
      this.lastTime = time;
      const row = new Float32Array(width).fill(NaN);
      row.set(values.subarray(j * stride, j * stride + Math.min(width, stride)));
      this.pendingSamples.push({ time, values: row });
      if (this.pendingSamples.length >= 500) this.flushSamples();
    }
  }
  private distribute(p: Packet, target?: Viewer) {
    if (target) this.enqueue(target, p);
    else for (const v of this.viewers.values()) if (v.ready) this.enqueue(v, p);
  }
  private textPackets(lines: Line[], target?: Viewer) {
    // Worst-case JSON escaping costs six bytes per UTF-16 code unit; protocol caps at 64 records/frame.
    for (let i = 0; i < lines.length;) {
      const records: Line[] = [];
      let size = 128;
      while (
        i < lines.length &&
        records.length < 64 &&
        size + 256 + 6 * lines[i]!.text.length <= MAX_TAILCAT_FRAME_BYTES
      ) {
        const line = lines[i++]!;
        size += 256 + 6 * line.text.length;
        records.push(line);
      }
      const seq = ++this.seq;
      const bytes = encodeFrame(F.TEXT, { rev: this.revision, seq, records, historical: !!target });
      this.distribute({ bytes, seq, records: records.length }, target);
    }
  }
  private flushLines() {
    if (!this.pendingLines.length) return;
    const lines = this.pendingLines;
    this.pendingLines = [];
    this.lines = this.lines.concat(lines).slice(-60);
    if (this.online) this.textPackets(lines);
  }
  private samplePacket(samples: Sample[], target?: Viewer) {
    if (!samples.length) return;
    const channelCount = samples[0]!.values.length;
    if (!channelCount) return;
    const maxPerFrame = Math.max(
      1,
      Math.min(1024, Math.floor((MAX_TAILCAT_FRAME_BYTES - 26) / (channelCount * 4 + 8))),
    );
    for (let offset = 0; offset < samples.length; offset += maxPerFrame) {
      const slice = samples.slice(offset, offset + maxPerFrame);
      const first = slice[0]!;
      const values = new Float32Array(slice.length * channelCount);
      const step = (slice[1]?.time ?? first.time) - first.time;
      let uniform = true;
      slice.forEach(({ time, values: row }, i) => {
        values.set(row, i * channelCount);
        if (first.time + i * step !== time) uniform = false;
      });
      const seq = ++this.seq;
      const bytes = encodeFrame(F.SAMPLES, {
        rev: this.revision,
        seq,
        channelCount,
        values,
        baseTimeUs: first.time,
        stepTimeUs: uniform ? step : 0,
        timestamps: uniform ? undefined : Float64Array.from(slice, (s) => s.time),
      });
      this.distribute({ bytes, seq, samples: slice.length }, target);
    }
  }
  private flushSamples() {
    if (!this.pendingSamples.length) return;
    const samples = this.pendingSamples;
    this.pendingSamples = [];
    this.samples = this.samples.concat(samples).slice(-500);
    if (this.online) this.samplePacket(samples);
  }
  private tick() {
    if (!this.valid()) return;
    const now = Date.now();
    for (const v of this.viewers.values()) {
      if (now - v.lastSeen >= (v.ready ? 45000 : 10000)) {
        this.remove(v.id);
        continue;
      }
      if (v.ready && now - v.lastPing >= 15000) {
        v.lastPing = now;
        this.enqueue(v, { bytes: encodeFrame(F.PING, now) });
      }
    }
    this.flushLines();
    this.flushSamples();
    if (!this.disclosure.metrics || now < this.metricsAt) return;
    const config = this.config();
    if (JSON.stringify(config) !== this.metadata) this.reconfigure();
    this.metricsAt = now + 250;
    const rows = Array.from(this.runtime.extractor.points.values(), ({ stats }, i) => {
      const { value, min, max, avg, count, status } = stats;
      return {
        id: config.metricSchema[i]!.id,
        value: typeof value === 'string' ? scrubTerminalLine(value).slice(0, 256) : value,
        min,
        max,
        avg: Number.isFinite(avg) ? avg : undefined,
        count,
        status,
      };
    });
    this.latest = { rev: this.revision, seq: ++this.seq, timestampUs: nowUs(), rows };
    if (this.online) this.distribute({ bytes: encodeFrame(F.METRICS, this.latest) });
  }
  private welcome(v: Viewer, credits: number) {
    if (v.ready) throw Error('重复握手');
    this.metricsAt = 0;
    this.tick();
    if (!this.viewers.has(v.id)) return;
    v.ready = true;
    v.credits = Math.min(WINDOW_BYTES, credits);
    this.enqueue(v, {
      bytes: encodeFrame(F.WELCOME, {
        protocol: PROTOCOL,
        version: 1,
        shareGeneration: this.shareGeneration,
        revision: this.revision,
        hostTitle: 'SerialForge · S' + (this.slotIndex + 1),
        sourceLabel: this.transportLabel.slice(0, 80),
        ...this.config(),
      }),
    });
    if (this.latest) this.enqueue(v, { bytes: encodeFrame(F.METRICS, { ...this.latest, seq: ++this.seq }) });
    if (this.lines.length) this.textPackets(this.lines, v);
    if (this.samples.length) this.samplePacket(this.samples, v);
  }
  private event(e: BackendEvent) {
    if (e.type === 'fatal') return this.stopShare(e.error);
    if (!this.valid()) return;
    if (e.type === 'accept') {
      if (e.serverId !== this.listener?.serverId || this.viewers.size >= this.maxViewers)
        return this.backend?.closeConn(e.connId);
      this.viewers.set(e.connId, new Viewer(e.connId, e.peer));
      return;
    }
    const v = this.viewers.get(e.connId);
    if (!v) return;
    if (e.type === 'closed') {
      this.viewers.delete(v.id);
      return;
    }
    try {
      for (const f of v.reader.push(e.bytes)) {
        if (!v.ready && f.type !== F.HELLO) return this.remove(v.id);
        switch (f.type) {
          case F.HELLO:
            this.welcome(v, f.payload.initialCredits);
            break;
          case F.CREDIT:
            v.gapReady = !!v.gap;
            v.credits = Math.min(WINDOW_BYTES, v.credits + f.payload);
            this.pump(v);
            break;
          case F.PING:
            this.enqueue(v, { bytes: encodeFrame(F.PONG, f.payload) });
            break;
          case F.PONG:
            break;
          default:
            return this.remove(v.id);
        }
        v.lastSeen = Date.now();
      }
    } catch {
      this.remove(v.id);
    }
  }
  private enqueue(v: Viewer, p: Packet) {
    if (!this.viewers.has(v.id)) return;
    const type = p.bytes[2];
    // Control messages bypass data credits, but share the bounded serial writer.
    if (consumesCredit(type!)) {
      if (v.gap || p.bytes.length > v.credits || v.queued + p.bytes.length > WINDOW_BYTES) {
        if (p.seq !== undefined) {
          const gap = (v.gap ??= {
            rev: this.revision,
            fromSeq: p.seq,
            toSeq: p.seq,
            droppedRecords: 0,
            droppedSamples: 0,
            reason: 'backpressure',
          });
          gap.toSeq = p.seq;
          gap.droppedSamples += p.samples ?? 0;
          gap.droppedRecords += p.records ?? 0;
        }
        return;
      }
      v.credits -= p.bytes.length;
    }
    if (v.queued + p.bytes.length > WINDOW_BYTES) return this.remove(v.id);
    v.queue.push(p);
    v.queued += p.bytes.length;
    this.pump(v);
  }
  private pump(v: Viewer) {
    if (v.writing || !this.backend || !this.viewers.has(v.id)) return;
    let packet = v.queue.shift();
    if (packet) v.queued -= packet.bytes.length;
    else if (v.gap && v.gapReady && v.credits > 0) {
      packet = { bytes: encodeFrame(F.GAP, v.gap) };
      v.gapReady = false;
      v.gap = undefined;
    }
    if (!packet) return;
    const { bytes } = packet;
    v.writing = true;
    void this.backend.write(v.id, bytes).then(
      () => {
        v.sent += bytes.length;
        this.txBytes += bytes.length;
        v.writing = false;
        this.pump(v);
      },
      () => this.remove(v.id),
    );
  }
  remove(id: number, ban = false) {
    if (!this.viewers.delete(id) || !this.listener) return;
    if (ban) this.backend?.kickPeer(this.listener.serverId, id, true);
    else this.backend?.closeConn(id);
  }
  stopShare(reason = '主机已停止分享') {
    const backend = this.backend;
    this.backend = undefined;
    this.stage = 'stopped';
    this.cleanup.splice(0).forEach((fn) => fn());
    if (backend) {
      for (const v of this.viewers.values())
        void backend.write(v.id, encodeFrame(F.END, { reason: reason.slice(0, 256) })).catch(() => {});
      if (this.listener) backend.closeServer(this.listener.serverId);
      backend.dispose();
    }
    this.listener = undefined;
    this.viewers.clear();
    this.lines = this.pendingLines = [];
    this.samples = this.pendingSamples = [];
    this.latest = undefined;
    if (activeShare === this) activeShare = undefined;
  }
}
export let activeShare: TailcatShareHost | undefined;
export async function startShare(options: ShareOptions) {
  if (activeShare) throw Error('已有正在运行的分享');
  const share = (activeShare = new TailcatShareHost(options));
  try {
    await share.start();
    return share;
  } catch (error) {
    share.stopShare();
    throw error;
  }
}
export function stopShare(reason?: string) {
  activeShare?.stopShare(reason);
}
