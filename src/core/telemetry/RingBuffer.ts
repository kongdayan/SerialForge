import type { Frame } from '../protocol/demux/BoundedStreamDemuxer';

export class RingBuffer {
  readonly timestamps: Float64Array;
  readonly validity: Uint32Array;
  readonly values: Float32Array[];
  total = 0;
  constructor(
    readonly channels: string[],
    readonly capacity = 12000,
  ) {
    if (channels.length > 32 || capacity < 1) throw Error('无效环形缓冲区配置');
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
  push(time: number, samples: Record<string, number>) {
    const i = this.total++ % this.capacity;
    this.timestamps[i] = time;
    let mask = 0;
    for (let c = 0; c < this.channels.length; c++) {
      const n = samples[this.channels[c]!];
      if (n !== undefined && Number.isFinite(n)) {
        this.values[c]![i] = n;
        mask |= 1 << c;
      }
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
    copy.total = this.total;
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
  private indexes: Record<LogFilter, FrameIndex>;
  constructor(
    readonly capacity = 20000,
    readonly byteLimit = 8 * 1024 * 1024,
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
  push(f: Frame) {
    const { all } = this.indexes;
    if (f.rawBytes.length > this.byteLimit) return;
    while (all.length >= this.capacity || this.bytes + f.rawBytes.length > this.byteLimit) {
      const old = all.shift();
      this.category(old).shift();
      this.bytes -= old.rawBytes.length;
    }
    this.bytes += f.rawBytes.length;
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
