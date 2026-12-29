import { EnvelopePyramid } from './EnvelopePyramid';
import type { Frame } from '../protocol/demux/BoundedStreamDemuxer';

export class RingBuffer {
  readonly frameIds: Uint32Array;
  readonly timestamps: Float64Array;
  readonly validity: Uint32Array;
  readonly values: Float32Array[];
  readonly pyramid: EnvelopePyramid;
  get byteLength() {
    return (
      this.timestamps.byteLength +
      this.frameIds.byteLength +
      this.validity.byteLength +
      this.values.length * this.capacity * 4 +
      this.pyramid.byteLength
    );
  }
  total = 0;
  constructor(
    readonly channels: string[],
    readonly capacity = 12000,
  ) {
    if (channels.length > 32 || capacity < 1) throw Error('无效环形缓冲区配置');
    this.pyramid = new EnvelopePyramid(this);
    this.frameIds = new Uint32Array(capacity);
    this.timestamps = new Float64Array(capacity);
    this.validity = new Uint32Array(capacity);
    this.values = channels.map(() => new Float32Array(capacity));
  }
  get length() {
    return Math.min(this.total, this.capacity);
  }
  get start() {
    return this.total - this.length;
  }
  time(index: number) {
    return this.timestamps[index % this.capacity]!;
  }
  get(index: number, channel: number) {
    if (index < this.start || index >= this.total) return;
    const i = index % this.capacity;
    if (this.validity[i]! & (1 << channel)) return this.values[channel]![i];
  }
  frameId(index: number) {
    return index >= this.start && index < this.total ? this.frameIds[index % this.capacity] : undefined;
  }
  findFrame(id: number) {
    for (let i = this.total - 1; i >= this.start; i--) if (this.frameId(i) === id) return i;
    return -1;
  }
  nearest(time: number) {
    let i = Math.min(this.total - 1, this.lowerBound(time));
    if (i > this.start && time - this.time(i - 1) < this.time(i) - time) i--;
    return i;
  }
  push(time: number, samples: Record<string, number>, frameId = 0) {
    this.append(time, frameId, samples);
  }
  pushBatch(endUs: number, values: Float32Array, stride: number, periodUs = 20, frameId = 0) {
    const start = Math.max(
      endUs - (values.length / stride - 1) * periodUs,
      this.length ? this.time(this.total - 1) + periodUs : -Infinity,
    );
    for (let i = 0; i < values.length; i += stride)
      this.append(start + (i / stride) * periodUs, frameId, undefined, values, i, stride);
  }
  private append(
    time: number,
    frameId: number,
    samples?: Record<string, number>,
    batch?: Float32Array,
    offset = 0,
    stride = 0,
  ) {
    const index = this.total++,
      i = index % this.capacity;
    this.timestamps[i] = time;
    this.frameIds[i] = frameId;
    let mask = 0;
    for (let c = 0; c < this.channels.length; c++) {
      const n = samples ? samples[this.channels[c]!] : c < stride ? batch![offset + c] : undefined;
      const value = n == null ? NaN : Math.fround(n);
      this.values[c]![i] = value;
      if (Number.isFinite(value)) mask |= 1 << c;
      this.pyramid.push(index, c, value);
    }
    this.validity[i] = mask;
  }
  lowerBound(time: number) {
    let lo = this.start,
      hi = this.total;
    while (lo < hi) {
      const mid = Math.floor((hi + lo) / 2);
      if (this.time(mid) < time) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }
  snapshot() {
    const copy = new RingBuffer(this.channels, this.capacity);
    copy.pyramid.copyFrom(this.pyramid);
    copy.total = this.total;
    copy.frameIds.set(this.frameIds);
    copy.timestamps.set(this.timestamps);
    copy.validity.set(this.validity);
    this.values.forEach((v, i) => copy.values[i]!.set(v));
    return copy;
  }
  clear() {
    this.total = 0;
  }
}

export type LogFilter = 'all' | 'log' | 'telemetry';
class FrameIndex {
  private records: (Frame | undefined)[] = [];
  head = 0;
  length = 0;
  constructor(readonly capacity: number) {}
  at(i: number) {
    return i >= 0 && i < this.length ? this.records[(this.head + i) % this.capacity] : undefined;
  }
  push(f: Frame) {
    this.records[(this.head + this.length++) % this.capacity] = f;
  }
  shift() {
    const i = this.head++ % this.capacity;
    const f = this.records[i]!;
    this.records[i] = undefined;
    this.length--;
    return f;
  }
  clear() {
    this.records = [];
    this.head = 0;
    this.length = 0;
  }
}
export class FrameStore {
  private bytes = 0;
  get byteLength() {
    return this.bytes;
  }
  private indexes: Record<LogFilter, FrameIndex>;
  constructor(
    readonly capacity = 20000,
    readonly byteLimit = 8 * 1024 * 1024,
    private accountText = false,
  ) {
    this.indexes = {
      all: new FrameIndex(capacity),
      log: new FrameIndex(capacity),
      telemetry: new FrameIndex(capacity),
    };
  }
  view(filter: LogFilter = 'all') {
    return this.indexes[filter];
  }
  private category(f: Frame) {
    return this.indexes[f.kind === 'telemetry' ? 'telemetry' : 'log'];
  }
  private size(f: Frame) {
    // Charge UTF-16 and per-record overhead when sharing the global data budget.
    return f.rawBytes.length + (this.accountText ? 2 * f.text.length + 160 : 0);
  }
  push(f: Frame) {
    const size = this.size(f);
    const { all } = this.indexes;
    if (size > this.byteLimit) return;
    while (all.length >= this.capacity || this.bytes + size > this.byteLimit) {
      const old = all.shift();
      this.category(old).shift();
      this.bytes -= this.size(old);
    }
    this.bytes += size;
    all.push(f);
    this.category(f).push(f);
  }
  clear() {
    this.bytes = 0;
    this.indexes.all.clear();
    this.indexes.log.clear();
    this.indexes.telemetry.clear();
  }
}
