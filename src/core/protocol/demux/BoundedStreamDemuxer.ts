import { TextCodec } from '../encoding/textCodec';
import { RxRules } from '../matcher/RxRules';
import type { Captures } from '../matcher/TypedRxMatcher';
import { fireWater, JustFloatParser } from './vofa';
import type { Channel, Value, OpenThingProfile, Operation } from '../../../profiles/schema/openThingSchema';
import { genericSerialProfile } from '../../../profiles/builtin/genericSerialProfile';
import { nowUs } from '../../transport/types';
import { MASK, redact, secretKeys } from '../template/ProtocolTemplateEngine';

export interface Frame {
  epoch?: number;
  written?: boolean;
  frameId: number;
  direction: 'rx' | 'tx' | 'event';
  kind: 'log' | 'telemetry' | 'ack' | 'error';
  rawBytes: Uint8Array;
  text: string;
  timestampUs: number;
  deviceTimeUs?: number;
  samples?: Record<string, number>;
  id?: string;
  value?: Value;
  seq?: number;
  ack?: boolean;
  parseError?: boolean;
  unsolicited?: boolean;
  captures?: Captures;
}
const encoder = new TextEncoder();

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
function parse(text: string, channels: Channel[], ids: ReadonlyMap<string, string>): Partial<Frame> {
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
      if (Object.keys(samples).length || 'ts_us' in obj)
        return {
          kind: 'telemetry',
          samples,
          seq: obj.seq,
          deviceTimeUs: Number.isSafeInteger(obj.ts_us) && obj.ts_us >= 0 ? obj.ts_us : undefined,
        };
    } catch {
      return { kind: 'error', parseError: true };
    }
  }
  if (text === 'OK') return { kind: 'ack', ack: true };
  if (/^ERROR\b/.test(text)) return { kind: 'error', ack: false };
  const kv = /^(?:\+([\w.]+):|(?:attr[:.]|cmd[:.])?([\w.]+)=)\s*(.*)$/.exec(text);
  if (kv) {
    const key = kv[1] ?? kv[2]!;
    const id = ids.get(key) ?? key;
    let value: Value = kv[3]!;
    try {
      value = JSON.parse(kv[3]!);
    } catch {
      /* plain string */
    }
    if (!isValue(value)) return { kind: 'error', parseError: true };
    return { kind: 'ack', id, value };
  }
  return {};
}
export class BoundedStreamDemuxer {
  private line = new Uint8Array(65536);
  private length = 0;
  private overflow = false;
  private cr = false;
  private nextId = 1;
  private channels: Channel[];
  private codec: TextCodec;
  private rules!: RxRules;
  private secrets!: Set<string>;
  private ids = new Map<string, string>();
  private floats?: JustFloatParser;
  private csv: boolean;
  pendingId?: string;
  pendingOperation?: Operation;
  pendingEcho?: string;
  constructor(input: Channel[] | OpenThingProfile = genericSerialProfile) {
    const profile = Array.isArray(input) ? { ...genericSerialProfile, channels: input } : input;
    this.channels = profile.channels;
    this.codec = new TextCodec(profile.encoding);
    this.setRules(profile);
    this.csv = profile.enabledDemuxers.includes('firewater');
    if (profile.enabledDemuxers.includes('justfloat'))
      this.floats = new JustFloatParser(profile.justFloatChannels ?? 4);
  }
  setRules(profile: OpenThingProfile) {
    const items = [...profile.attributes, ...profile.actions];
    this.rules = new RxRules(items);
    this.secrets = secretKeys(profile.attributes);
    this.ids.clear();
    for (const item of items) {
      this.ids.set(item.key, item.id);
      this.ids.set(item.legacyId, item.id);
    }
  }
  record(
    direction: Frame['direction'],
    text: string,
    rawBytes: Uint8Array = encoder.encode(text),
    timestampUs = nowUs(),
    kind: Frame['kind'] = 'log',
  ): Frame {
    const safe = redact(text, this.secrets);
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
    this.resetLine();
  }
  private resetLine() {
    this.floats?.reset();
    this.codec.reset();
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
    let text: string;
    try {
      text = this.codec.decode(bytes.subarray(0, this.length));
    } catch {
      this.resetLine();
      return { ...this.record('event', '无效 ASCII 字节', undefined, time, 'error'), parseError: true };
    }
    const overflow = this.overflow;
    this.resetLine();
    if (overflow)
      return { ...this.record('event', '帧超过 64 KiB，已丢弃', undefined, time, 'error'), parseError: true };
    const frame = this.record('rx', text, bytes, time);
    if (frame.text !== text) {
      const safe = frame.text.replaceAll(MASK, '********');
      frame.rawBytes = this.codec.encode(safe + String.fromCharCode(...tail));
    }
    const csv = this.csv ? fireWater(frame.text, this.channels) : undefined;
    if (csv) return Object.assign(frame, { kind: 'telemetry' as const, samples: csv });
    Object.assign(frame, parse(frame.text.trim(), this.channels, this.ids));
    if (frame.text !== this.pendingEcho) this.rules.apply(frame, this.pendingId, this.pendingOperation);
    return frame;
  }
  flush(time = nowUs()) {
    return this.cr || this.length ? [this.finish(this.cr ? [13] : [], time)] : [];
  }
  push(input: Uint8Array, time = nowUs()) {
    const out: Frame[] = [];
    if (this.floats) {
      const { values, errors } = this.floats.push(input);
      const n = this.floats.channels;
      if (errors)
        out.push({
          ...this.record('event', 'JustFloat 帧尾错误 × ' + errors, undefined, time, 'error'),
          parseError: true,
        });
      for (let i = 0; i < values.length; i += n) {
        const samples: Record<string, number> = {};
        const bytes = new Uint8Array((n + 1) * 4),
          view = new DataView(bytes.buffer);
        for (let c = 0; c < n; c++) {
          const value = values[i + c]!;
          view.setFloat32(c * 4, value, true);
          if (Number.isFinite(value) && this.channels[c]) samples[this.channels[c]!.id] = value;
        }
        view.setFloat32(n * 4, Infinity, true);
        out.push({
          ...this.record('rx', 'JustFloat', bytes, time - 20 * ((values.length - i) / n - 1), 'telemetry'),
          samples,
        });
      }
      return out;
    }
    const text = (b: number) => {
      if (this.cr) {
        out.push(this.finish(b === 10 ? [13, 10] : [13], time));
        if (b === 10) return;
      }
      if (b === 13) this.cr = true;
      else if (b === 10 || b === 0) out.push(this.finish([b], time));
      else if (this.length < this.line.length) this.line[this.length++] = b;
      else this.overflow = true;
    };
    for (const b of input) text(b);
    return out;
  }
}
