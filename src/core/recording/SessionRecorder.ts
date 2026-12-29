import { secretKeys } from '../protocol/template/ProtocolTemplateEngine';
import type { OpenThingProfile } from '../../profiles/schema/openThingSchema';
import { cleanProfile } from '../../profiles/urlCodec';
import type { Frame } from '../protocol/demux/BoundedStreamDemuxer';
import RecordingWorker from '../../workers/recording.worker?worker&inline';
import { SegmentedCapture, encodeRecord, recoverSegmentedCapture, type RecordType } from './SegmentedCapture';
import type { RingBuffer } from '../telemetry/RingBuffer';
import { formatHexBytes } from '../protocol/hex';

export type CaptureMode = 'redacted' | 'raw';
export interface Packet {
  timestampUs: number;
  direction: Frame['direction'];
  bytes: Uint8Array;
}
export interface Capture {
  profile: OpenThingProfile;
  mode: CaptureMode;
  packets: Packet[];
}
function base64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
export function parseCapture(text: string): Capture {
  if (text.length > 24 * 1024 * 1024) throw Error('录制文件过大');
  const { version, mode, profile, packets } = JSON.parse(text);
  if (
    version !== 1 ||
    !['raw', 'redacted'].includes(mode) ||
    !Array.isArray(packets) ||
    packets.length > 100000
  )
    throw Error('无效录制格式');
  let last = 0,
    total = 0;
  return {
    mode,
    profile: cleanProfile(profile),
    packets: packets.map(({ timestampUs, direction, bytes }) => {
      if (
        !Number.isSafeInteger(timestampUs) ||
        timestampUs < last ||
        !['rx', 'tx', 'event'].includes(direction) ||
        typeof bytes !== 'string' ||
        bytes.length > 2 * 1024 * 1024
      )
        throw Error('无效录制包');
      last = timestampUs;
      const data = Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0));
      total += data.length;
      if (total > 12 * 1024 * 1024) throw Error('录制数据过大');
      return { timestampUs, direction, bytes: data };
    }),
  };
}
export type Format = 'sforge.json' | 'jsonl' | 'csv';
export function exportCapture(capture: Capture, format: Format = 'sforge.json') {
  const packets = capture.packets;
  if (format === 'csv')
    return [
      'timestamp_us,direction,hex',
      ...packets.map((p) => [p.timestampUs, p.direction, formatHexBytes(p.bytes)].join(',')),
    ].join('\n');
  const rows = packets.map((p) => ({ ...p, bytes: base64(p.bytes) }));
  if (format === 'jsonl') return rows.map((r) => JSON.stringify(r)).join('\n');
  return JSON.stringify({
    version: 1,
    profile: cleanProfile(capture.profile),
    mode: capture.mode,
    packets: rows,
  });
}
export function telemetryCsv(ring: RingBuffer) {
  const lines = ['timestamp_us,' + ring.channels.join(',')];
  for (let i = ring.start; i < ring.total; i++)
    lines.push([ring.time(i), ...ring.channels.map((_, c) => ring.get(i, c))].join(','));
  return lines.join('\n');
}
export async function remainingStorage() {
  try {
    const estimate = await globalThis.navigator?.storage?.estimate?.();
    if (estimate?.quota != null) return Math.max(0, estimate.quota - (estimate.usage ?? 0));
  } catch {
    /* Storage estimates are optional, including in private windows. */
  }
}
export function recoveredCapture(bytes: Uint8Array, profile: OpenThingProfile, mode: CaptureMode): Capture {
  const records = recoverSegmentedCapture(bytes);
  if (!records.length) throw Error('未找到完整记录');
  return {
    profile: cleanProfile(profile),
    mode,
    packets: records.map(({ recordType, timestampUs, payload }) => ({
      timestampUs,
      direction: recordType === 'rx' || recordType === 'tx' ? recordType : 'event',
      bytes: payload,
    })),
  };
}
export class SessionRecorder {
  active = false;
  capture?: Capture;
  usedBytes = 0;
  full = false;
  backlogBytes = 0;
  dropped = 0;
  count = 0;
  warning = '';
  available?: number;
  archive = '';
  memory = new SegmentedCapture();
  private worker?: Worker;
  private secrets = new Set<string>();
  private ready = false;
  private seq = 0;
  private lastTime = 0;
  private pending = 0;
  get usingOPFS() {
    return !!this.worker && this.ready;
  }
  get busy() {
    return this.active || !!this.worker;
  }
  constructor(
    readonly limit = 8 * 1024 * 1024,
    private epoch = () => 0,
  ) {}
  start(profile: OpenThingProfile, mode: CaptureMode = 'redacted', available?: number) {
    if (this.busy) throw Error('正在录制或封存');
    this.capture = { profile: cleanProfile(profile), mode, packets: [] };
    this.memory = new SegmentedCapture();
    this.secrets = secretKeys(profile.attributes);
    this.usedBytes =
      this.count =
      this.pending =
      this.seq =
      this.dropped =
      this.lastTime =
      this.backlogBytes =
        0;
    this.full = this.ready = false;
    this.warning = this.archive = '';
    this.available = available;
    this.active = true;
    if (!globalThis.navigator?.storage?.getDirectory || typeof Worker === 'undefined') return;
    if (available != null && available <= 1024 ** 2) {
      this.warning = '磁盘余量不足，已切换内存录制';
      return;
    }
    try {
      const worker = new RecordingWorker();
      this.worker = worker;
      const id = 'serialforge-' + crypto.randomUUID();
      worker.onmessage = ({ data }) => {
        if (worker !== this.worker) return;
        if (data.error) return this.failure(data.error);
        if (data.ready) {
          this.ready = true;
          this.archive = id;
        }
        if (data.consumed) {
          this.backlogBytes -= data.consumed;
          this.pending--;
        }
        if (data.closed) {
          worker.terminate();
          this.worker = undefined;
        }
      };
      worker.onerror = () => this.failure('OPFS Worker 不可用');
      worker.postMessage({ id, manifest: JSON.stringify({ mode, profile: this.capture.profile }) });
    } catch (e) {
      this.failure(String(e));
    }
  }
  private failure(reason: string) {
    this.worker?.terminate();
    this.worker = undefined;
    if (this.ready || this.full) {
      this.dropped += this.pending;
      this.active = false;
      this.warning = '写盘中断，已停止录制 · ' + reason;
    } else this.warning = '已切换内存录制 · ' + reason;
    this.pending = this.backlogBytes = 0;
  }
  stop() {
    if (this.active) this.worker?.postMessage({ stop: true });
    this.active = false;
    return this.capture;
  }
  record(packet: Packet, type: RecordType = packet.direction) {
    if (!this.active || !this.capture) return;
    const { packets, mode, profile } = this.capture;
    const timestampUs = Math.max(this.lastTime, Math.round(packet.timestampUs));
    this.lastTime = timestampUs;
    const bytes = encodeRecord(
      { recordType: type, sessionEpoch: this.epoch(), seq: ++this.seq, timestampUs, payload: packet.bytes },
      profile.enabledDemuxers.includes('justfloat') && type === 'rx' ? 'raw' : mode,
      profile.encoding,
      this.secrets,
    );
    const size = bytes.length + 69;
    if (this.usedBytes + size > this.limit || packets.length >= 100000) this.full = true;
    if (!this.worker && this.full) {
      this.dropped++;
      this.stop();
      return;
    }
    if (this.worker) {
      if (this.available != null && this.available < bytes.length + 16 + 1024 ** 2) {
        this.warning = '磁盘配额不足，已封存分段';
        this.dropped++;
        this.stop();
        return;
      }
      if (this.backlogBytes + bytes.length > 2 * 1024 ** 2 || this.pending >= 4096) {
        this.warning = '录制积压超限，已停止并封存';
        this.dropped++;
        this.stop();
        return;
      }
      this.backlogBytes += bytes.length;
      this.pending++;
      if (this.available != null) this.available -= bytes.length + 16;
      this.worker.postMessage({ bytes });
    }
    this.count++;
    if (!this.full) {
      this.usedBytes += size;
      packets.push({ direction: packet.direction, timestampUs, bytes: this.memory.append(bytes) });
    }
  }
}
