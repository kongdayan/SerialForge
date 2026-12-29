import type { Channel, Value } from '../../../profiles/schema/openThingSchema';
import { smartScaleProfile } from '../../../profiles/builtin/smartScaleProfile';
import { nowUs } from '../../transport/types';
import { redact } from '../template/ProtocolTemplateEngine';

export interface Frame {
  frameId: number;
  direction: 'rx' | 'tx' | 'event';
  kind: 'log' | 'telemetry' | 'ack' | 'error';
  rawBytes: Uint8Array;
  text: string;
  timestampUs: number;
  samples?: Record<string, number>;
  id?: string;
  value?: Value;
  seq?: number;
  ack?: boolean;
  parseError?: boolean;
}
const encoder = new TextEncoder();
const decoder = new TextDecoder();
function lookup(obj: unknown, path: string) {
  for (const key of path.split('.')) {
    if (!obj || typeof obj !== 'object' || !Object.hasOwn(obj, key)) return;
    obj = (obj as Record<string, unknown>)[key];
  }
  return obj;
}
function isValue(v: unknown): v is Value {
  const scalar = (x: unknown) => typeof x === 'string' || (typeof x === 'number' && Number.isFinite(x));
  return scalar(v) || (!!v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every(scalar));
}
function parse(text: string, channels: Channel[]): Partial<Frame> {
  if (text.startsWith('{')) {
    try {
      const obj = JSON.parse(text);
      if (('seq' in obj && !Number.isSafeInteger(obj.seq)) || ('id' in obj && typeof obj.id !== 'string'))
        return { kind: 'error', parseError: true };
      if (obj.error || obj.ok === false) return { kind: 'error', id: obj.id, seq: obj.seq, ack: false };
      if (obj.ok === true || obj.ack !== undefined || (typeof obj.id === 'string' && 'value' in obj)) {
        if ('value' in obj && !isValue(obj.value)) return { kind: 'error', parseError: true };
        return { kind: 'ack', id: obj.id, seq: obj.seq, ack: obj.ack !== false, value: obj.value };
      }
      const samples: Record<string, number> = {};
      for (const c of channels) {
        const n = lookup(obj, c.path);
        if (typeof n === 'number' && Number.isFinite(Math.fround(n))) samples[c.id] = n;
      }
      if (Object.keys(samples).length || 'ts_us' in obj) return { kind: 'telemetry', samples, seq: obj.seq };
    } catch {
      return { kind: 'error', parseError: true };
    }
  }
  if (text === 'OK') return { kind: 'ack', ack: true };
  if (/^ERROR\b/.test(text)) return { kind: 'error', ack: false };
  if (text.startsWith('device/')) return { id: 'wifi.mac', value: text.slice(7) };
  const ip = /^Connected to (\d{1,3}(?:\.\d{1,3}){3})/.exec(text);
  if (ip) return { id: 'wifi.ip', value: ip[1] };
  const kv = /^(?:\+([\w.]+):|(?:attr[:.]|cmd[:.])?([\w.]+)=)\s*(.*)$/.exec(text);
  if (kv) {
    const id = kv[1] ? kv[1].toLowerCase().replaceAll('_', '.') : kv[2]!;
    let value: Value = kv[3]!;
    try {
      value = JSON.parse(kv[3]!);
    } catch {
      /* plain string */
    }
    if (!isValue(value)) return { kind: 'error', parseError: true };
    return { kind: 'ack', id: id === 'cwjap' ? 'wifi.config' : id, value };
  }
  return {};
}
export class BoundedStreamDemuxer {
  private line = new Uint8Array(65536);
  private length = 0;
  private overflow = false;
  private cr = false;
  private nextId = 1;
  constructor(private channels = smartScaleProfile.channels) {}
  record(
    direction: Frame['direction'],
    text: string,
    rawBytes: Uint8Array = encoder.encode(text),
    timestampUs = nowUs(),
    kind: Frame['kind'] = 'log',
  ): Frame {
    const safe = redact(text);
    return {
      frameId: this.nextId++,
      direction,
      kind,
      text: safe,
      rawBytes: safe === text ? rawBytes : encoder.encode(safe),
      timestampUs,
    };
  }
  reset() {
    this.length = 0;
    this.cr = false;
    this.overflow = false;
  }
  get pendingCR() {
    return this.cr;
  }
  private finish(tail: number[], time: number): Frame {
    const bytes = new Uint8Array(this.length + tail.length);
    bytes.set(this.line.subarray(0, this.length));
    bytes.set(tail, this.length);
    const text = decoder.decode(bytes.subarray(0, this.length));
    const overflow = this.overflow;
    this.reset();
    if (overflow)
      return { ...this.record('event', '帧超过 64 KiB，已丢弃', undefined, time, 'error'), parseError: true };
    const frame = this.record('rx', text, bytes, time);
    return Object.assign(frame, parse(frame.text.trim(), this.channels));
  }
  flush(time = nowUs()) {
    return this.cr || this.length ? [this.finish(this.cr ? [13] : [], time)] : [];
  }
  push(input: Uint8Array, time = nowUs()) {
    const out: Frame[] = [];
    for (const b of input) {
      if (this.cr) {
        out.push(this.finish(b === 10 ? [13, 10] : [13], time));
        if (b === 10) continue;
      }
      if (b === 13) this.cr = true;
      else if (b === 10 || b === 0) out.push(this.finish([b], time));
      else if (this.length < this.line.length) this.line[this.length++] = b;
      else this.overflow = true;
    }
    return out;
  }
}
