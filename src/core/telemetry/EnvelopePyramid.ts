import type { RingBuffer } from './RingBuffer';
export interface Bucket {
  first: number;
  last: number;
  min: number;
  max: number;
  minIndex: number;
  maxIndex: number;
  count: number;
}
const sizes = [16, 256, 4096];
// The raw ring owns the values. Store only in-bucket offsets so wraparound
// never loses precision and no object is allocated on the ingestion path.
export class EnvelopePyramid {
  private levels: Uint16Array[];
  constructor(private ring: RingBuffer) {
    this.levels = sizes.map(
      (size) => new Uint16Array((Math.ceil(ring.capacity / size) + 1) * ring.channels.length * 5),
    );
  }
  get byteLength() {
    return this.levels.reduce((sum, a) => sum + a.byteLength, 0);
  }
  copyFrom(other: EnvelopePyramid) {
    this.levels.forEach((a, i) => a.set(other.levels[i]!));
  }
  private offset(level: number, channel: number, index: number) {
    const size = sizes[level]!;
    return (
      ((Math.floor(index / size) % (Math.ceil(this.ring.capacity / size) + 1)) * this.ring.channels.length +
        channel) *
      5
    );
  }
  push(index: number, channel: number, value: number) {
    const raw = this.ring.values[channel]!,
      capacity = this.ring.capacity;
    for (let l = 0; l < 3; l++) {
      const a = this.levels[l]!,
        off = this.offset(l, channel, index),
        pos = index % sizes[l]!,
        start = index - pos;
      if (pos === 0) a[off + 4] = 0;
      if (!Number.isFinite(value)) continue;
      if (!a[off + 4]) {
        a[off] = a[off + 2] = a[off + 3] = pos;
      } else {
        if (value < raw[(start + a[off + 2]!) % capacity]!) a[off + 2] = pos;
        if (value > raw[(start + a[off + 3]!) % capacity]!) a[off + 3] = pos;
      }
      a[off + 1] = pos;
      a[off + 4]!++;
    }
  }
  bucket(level: number, channel: number, index: number): Bucket | undefined {
    const a = this.levels[level]!,
      size = sizes[level]!,
      base = index - (index % size);
    if (base < this.ring.start || base >= this.ring.total) return;
    const o = this.offset(level, channel, index),
      count = a[o + 4]!;
    if (!count) return;
    const minIndex = base + a[o + 2]!,
      maxIndex = base + a[o + 3]!;
    return {
      first: this.ring.get(base + a[o]!, channel)!,
      last: this.ring.get(base + a[o + 1]!, channel)!,
      min: this.ring.get(minIndex, channel)!,
      max: this.ring.get(maxIndex, channel)!,
      minIndex,
      maxIndex,
      count,
    };
  }
  // Half-open range. Descend at the two edges to avoid reading expired or off-screen samples.
  query(
    channel: number,
    from: number,
    to: number,
    width: number,
    visit: (index: number, value: number | undefined) => void,
  ) {
    const raw = this.ring.values[channel]!,
      capacity = this.ring.capacity;
    const end = Math.min(this.ring.total, to);
    let i = Math.max(from, this.ring.start);
    const density = (end - i) / Math.max(1, width);
    const level = density <= 2 ? -1 : density <= 32 ? 0 : density <= 512 ? 1 : 2;
    while (i < end) {
      let l = level;
      while (l >= 0 && (i % sizes[l]! !== 0 || i + sizes[l]! > end)) l--;
      if (l < 0) {
        visit(i, this.ring.get(i, channel));
        i++;
        continue;
      }
      const size = sizes[l]!,
        a = this.levels[l]!,
        o = this.offset(l, channel, i);
      const count = a[o + 4]!;
      if (!count) visit(i, undefined);
      else {
        const first = i + a[o]!,
          last = i + a[o + 1]!;
        const min = i + a[o + 2]!,
          max = i + a[o + 3]!;
        const left = Math.min(min, max),
          right = Math.max(min, max);
        const gap = count < last - first + 1;
        if (first > i) visit(i, undefined);
        visit(first, raw[first % capacity]);
        if (gap) visit(first, undefined);
        if (left !== first && left !== last) visit(left, raw[left % capacity]);
        if (right !== left && right !== last) visit(right, raw[right % capacity]);
        if (last !== first) visit(last, raw[last % capacity]);
        if (last < i + size - 1) visit(last, undefined);
      }
      i += size;
    }
  }
}
