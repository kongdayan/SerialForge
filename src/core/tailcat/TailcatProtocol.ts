import { z } from 'zod';

export const MAX_TAILCAT_FRAME_BYTES = 65536;
export const WINDOW_BYTES = 262144;
export const PROTOCOL = 'sforge-tc-v1';
export enum FrameType {
  HELLO = 1,
  WELCOME,
  METRICS,
  SAMPLES,
  TEXT,
  CONFIG,
  GAP,
  CREDIT,
  PING,
  PONG,
  END,
}
const common = [FrameType.PING, FrameType.PONG, FrameType.END];
export const VIEWER_ALLOWED_TYPES = new Set([FrameType.HELLO, FrameType.CREDIT, ...common]);
export const HOST_ALLOWED_TYPES = new Set([
  FrameType.WELCOME,
  FrameType.METRICS,
  FrameType.SAMPLES,
  FrameType.TEXT,
  FrameType.CONFIG,
  FrameType.GAP,
  ...common,
]);

export function validateTailcatShareToken(
  token: string,
): { ok: true; addr: string } | { ok: false; error: string } {
  return /^tc[A-Za-z0-9_-]{14,510}$/.test(token)
    ? { ok: true, addr: token }
    : { ok: false, error: '无效的 Tailcat 分享链接' };
}

const finite = z.number().finite();
const uint = finite.int().nonnegative().safe();
const seq = uint.max(0xffffffff);
const rev = uint.max(65535);
const label = z.string().max(80);
const id = label.min(1);
const handshake = { protocol: z.literal(PROTOCOL), version: z.literal(1) };
const disclosure = z
  .object({ metrics: z.boolean(), waveforms: z.boolean(), sanitizedTerminal: z.boolean() })
  .strict();
const channel = z
  .object({
    id,
    name: label,
    unit: label,
    precision: uint.max(8),
    color: z.string().regex(/^[a-zA-Z0-9#_-]{1,32}$/),
  })
  .strict();
const column = channel.extend({ summary: label });
const unique = (items: { id: string }[]) => new Set(items.map((x) => x.id)).size === items.length;
const config = {
  expiresAtMs: uint,
  disclosure,
  channels: z.array(channel).max(16).refine(unique),
  metricSchema: z.array(column).max(32).refine(unique),
};
const row = z
  .object({
    id,
    value: z.union([finite, z.string().max(256)]).optional(),
    min: finite.optional(),
    max: finite.optional(),
    avg: finite.optional(),
    count: uint,
    status: z.enum(['等待', '正常', '超上限', '超下限']),
  })
  .strict();
const record = z
  .object({
    frameId: uint,
    timestampUs: finite.safe(),
    direction: z.enum(['rx', 'tx', 'event']),
    kind: z.enum(['log', 'telemetry', 'event', 'error']),
    text: z.string().max(8192),
  })
  .strict();
const schemas = {
  [FrameType.HELLO]: z.object({ ...handshake, initialCredits: uint, label: label.optional() }).strict(),
  [FrameType.WELCOME]: z
    .object({
      ...handshake,
      shareGeneration: id,
      revision: rev,
      hostTitle: label,
      sourceLabel: label,
      ...config,
    })
    .strict(),
  [FrameType.METRICS]: z
    .object({ rev, seq, timestampUs: finite.safe(), rows: z.array(row).max(32).refine(unique) })
    .strict(),
  [FrameType.TEXT]: z
    .object({ rev, seq, historical: z.boolean().optional(), records: z.array(record).max(64) })
    .strict(),
  [FrameType.CONFIG]: z
    .object({ rev, effectiveSeq: seq, ...config, clearHistory: z.boolean().optional() })
    .strict(),
  [FrameType.GAP]: z
    .object({
      rev,
      fromSeq: seq,
      toSeq: seq,
      droppedRecords: uint,
      droppedSamples: uint,
      reason: z.enum(['backpressure', 'policy-change', 'source-reset']),
    })
    .strict()
    .refine((x) => x.fromSeq <= x.toSeq),
  [FrameType.END]: z.object({ reason: z.string().max(256) }).strict(),
};
export type TailcatDisplayChannel = z.infer<typeof channel>;
export type TailcatMetricColumn = z.infer<typeof column>;
export type TailcatDisclosure = z.infer<typeof disclosure>;
export type TailcatWelcome = z.infer<(typeof schemas)[FrameType.WELCOME]>;
export type TailcatMetricsFrame = z.infer<(typeof schemas)[FrameType.METRICS]>;
export type TailcatTextFrame = z.infer<(typeof schemas)[FrameType.TEXT]>;
export type TailcatConfigFrame = z.infer<(typeof schemas)[FrameType.CONFIG]>;
export type TailcatGapFrame = z.infer<(typeof schemas)[FrameType.GAP]>;
export interface TailcatSamples {
  rev: number;
  seq: number;
  channelCount: number;
  baseTimeUs: number;
  stepTimeUs: number;
  timestamps?: Float64Array;
  values: Float32Array;
}
type Payloads = { [K in keyof typeof schemas]: z.infer<(typeof schemas)[K]> } & {
  [FrameType.SAMPLES]: TailcatSamples;
  [FrameType.CREDIT]: number;
  [FrameType.PING]: number;
  [FrameType.PONG]: number;
};
export type TailcatFrame = { [K in FrameType]: { type: K; payload: Payloads[K] } }[FrameType];
export function consumesCredit(type: FrameType) {
  return type === FrameType.METRICS || type === FrameType.TEXT || type === FrameType.SAMPLES;
}

function check(ok: boolean): asserts ok {
  if (!ok) throw Error('无效的 Tailcat 数据帧');
}
function sampleSize(channels: number, count: number, flags: number) {
  check(
    Number.isInteger(channels) &&
      channels >= 1 &&
      channels <= 16 &&
      Number.isInteger(count) &&
      count >= 1 &&
      count <= 1024 &&
      (flags === 0 || flags === 1),
  );
  return 26 + count * (channels * 4 + (flags ? 0 : 8));
}
function checkClock(base: number, step: number, count: number) {
  check(
    Number.isFinite(base) &&
      Number.isFinite(step) &&
      step >= 0 &&
      Math.abs(base) <= Number.MAX_SAFE_INTEGER &&
      Math.abs(base + (count - 1) * step) <= Number.MAX_SAFE_INTEGER,
  );
}
function packSamples(s: TailcatSamples) {
  const count = s.values.length / s.channelCount;
  const flags = s.timestamps ? 0 : 1;
  const size = sampleSize(s.channelCount, count, flags);
  check(size <= MAX_TAILCAT_FRAME_BYTES && (!s.timestamps || s.timestamps.length === count));
  checkClock(s.baseTimeUs, s.stepTimeUs, count);
  const bytes = new Uint8Array(size);
  const v = new DataView(bytes.buffer);
  v.setUint16(0, rev.parse(s.rev));
  v.setUint32(2, seq.parse(s.seq));
  v.setUint8(6, s.channelCount);
  v.setUint8(7, flags);
  v.setUint16(8, count);
  v.setFloat64(10, s.baseTimeUs);
  v.setFloat64(18, s.stepTimeUs);
  let i = 26;
  if (s.timestamps)
    for (const [j, t] of s.timestamps.entries()) {
      check(Math.abs(t) <= Number.MAX_SAFE_INTEGER && (!j || t >= s.timestamps[j - 1]!));
      v.setFloat64(i, t);
      i += 8;
    }
  for (const n of s.values) {
    check(Math.abs(n) !== Infinity);
    v.setFloat32(i, n, true);
    i += 4;
  }
  return bytes;
}
function unpackSamples(v: DataView): TailcatSamples {
  check(v.byteLength >= 26);
  const channelCount = v.getUint8(6),
    flags = v.getUint8(7),
    count = v.getUint16(8);
  check(sampleSize(channelCount, count, flags) === v.byteLength);
  const baseTimeUs = v.getFloat64(10),
    stepTimeUs = v.getFloat64(18);
  checkClock(baseTimeUs, stepTimeUs, count);
  const timestamps = flags ? undefined : new Float64Array(count);
  let i = 26;
  if (timestamps)
    for (let j = 0; j < count; j++, i += 8) {
      const t = v.getFloat64(i);
      check(Math.abs(t) <= Number.MAX_SAFE_INTEGER && (!j || t >= timestamps[j - 1]!));
      timestamps[j] = t;
    }
  const values = new Float32Array(channelCount * count);
  // NaN represents a missing channel in the source ring.
  for (let j = 0; j < values.length; j++, i += 4) {
    const n = v.getFloat32(i, true);
    check(Math.abs(n) !== Infinity);
    values[j] = n;
  }
  return {
    rev: v.getUint16(0),
    seq: v.getUint32(2),
    channelCount,
    baseTimeUs,
    stepTimeUs,
    timestamps,
    values,
  };
}
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });
const credit = uint.min(1).max(WINDOW_BYTES);
export function encodeFrame<K extends FrameType>(type: K, payload: Payloads[K]): Uint8Array {
  let body: Uint8Array;
  if (type === FrameType.SAMPLES) body = packSamples(payload as TailcatSamples);
  else if (type === FrameType.CREDIT || type === FrameType.PING || type === FrameType.PONG) {
    body = new Uint8Array(type === FrameType.CREDIT ? 4 : 8);
    const v = new DataView(body.buffer);
    if (type === FrameType.CREDIT) v.setUint32(0, credit.parse(payload));
    else v.setFloat64(0, finite.parse(payload));
  } else body = encoder.encode(JSON.stringify(schemas[type as keyof typeof schemas].parse(payload)));
  const n = body.length;
  check(n <= MAX_TAILCAT_FRAME_BYTES);
  const out = new Uint8Array(6 + n);
  out.set([0x53, 0x46, type, n >>> 16, n >>> 8, n]);
  out.set(body, 6);
  return out;
}
function decode(type: FrameType, bytes: Uint8Array): TailcatFrame {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  switch (type) {
    case FrameType.SAMPLES:
      return { type, payload: unpackSamples(v) };
    case FrameType.CREDIT:
      check(bytes.length === 4);
      return { type, payload: credit.parse(v.getUint32(0)) };
    case FrameType.PING:
    case FrameType.PONG:
      check(bytes.length === 8);
      return { type, payload: finite.parse(v.getFloat64(0)) };
    default:
      return { type, payload: schemas[type].parse(JSON.parse(decoder.decode(bytes))) } as TailcatFrame;
  }
}

// Retain only a header and at most one validated, incomplete payload.
export class TailcatFrameReader {
  private header = new Uint8Array(6);
  private body?: Uint8Array;
  private used = 0;
  constructor(
    private allowed: ReadonlySet<FrameType> = new Set([...VIEWER_ALLOWED_TYPES, ...HOST_ALLOWED_TYPES]),
  ) {}
  push(chunk: Uint8Array): Array<TailcatFrame & { wireBytes: number }> {
    check(this.used + chunk.length <= 131072);
    const result: Array<TailcatFrame & { wireBytes: number }> = [];
    for (let offset = 0; offset < chunk.length;) {
      const target = this.body ?? this.header;
      const take = Math.min(chunk.length - offset, target.length - this.used);
      target.set(chunk.subarray(offset, offset + take), this.used);
      offset += take;
      this.used += take;
      if (this.used < target.length) break;
      this.used = 0;
      const h = this.header;
      const type = h[2]!;
      if (!this.body) {
        const size = h[3]! * 65536 + h[4]! * 256 + h[5]!;
        check(
          h[0] === 0x53 &&
            h[1] === 0x46 &&
            this.allowed.has(type) &&
            size > 0 &&
            size <= MAX_TAILCAT_FRAME_BYTES,
        );
        this.body = new Uint8Array(size);
      } else {
        result.push({ ...decode(type, this.body), wireBytes: this.body.length + 6 });
        this.body = undefined;
      }
    }
    return result;
  }
}
