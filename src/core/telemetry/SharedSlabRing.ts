// One producer, one independent cursor per reader. Positions are absolute byte
// offsets so a slow observer can detect overwritten data without blocking RX.
export class SharedSlabRing {
  readonly buffer: SharedArrayBuffer;
  private readonly header: BigInt64Array;
  private readonly bytes: Uint8Array;
  private cursor = 0;
  static supported() {
    return (
      !!globalThis.crossOriginIsolated &&
      typeof SharedArrayBuffer !== 'undefined' &&
      globalThis.location?.protocol !== 'file:'
    );
  }
  constructor(source: number | SharedArrayBuffer = 1024 * 1024) {
    this.buffer = typeof source === 'number' ? new SharedArrayBuffer(24 + source) : source;
    this.header = new BigInt64Array(this.buffer, 0, 3);
    this.bytes = new Uint8Array(this.buffer, 24);
    if (!this.bytes.length) throw Error('空共享缓冲区');
  }
  get committed() {
    return Number(Atomics.load(this.header, 0));
  }
  get generation() {
    return Number(Atomics.load(this.header, 1));
  }
  write(input: Uint8Array) {
    if (input.length > this.bytes.length) throw RangeError('分片过大');
    const start = this.committed;
    const offset = start % this.bytes.length;
    const n = Math.min(input.length, this.bytes.length - offset);
    Atomics.store(this.header, 2, BigInt(start + input.length)); // reserve before overwriting
    Atomics.add(this.header, 1, 1n); // odd while writing
    this.bytes.set(input.subarray(0, n), offset);
    this.bytes.set(input.subarray(n), 0);
    Atomics.store(this.header, 0, BigInt(start + input.length));
    Atomics.add(this.header, 1, 1n);
    return start;
  }
  // The worker owns outstanding queue credits until it reports consumed.
  // Contiguous reads can therefore parse the slab directly without copying.
  readReserved(length: number) {
    const offset = this.cursor % this.bytes.length;
    if (offset + length > this.bytes.length) return this.read(length);
    if (this.cursor + length > this.committed || this.committed - this.cursor > this.bytes.length) return;
    this.cursor += length;
    return this.bytes.subarray(offset, offset + length);
  }
  read(length: number, start = this.cursor) {
    const committed = this.committed;
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(length) ||
      start < 0 ||
      length < 0 ||
      start + length > committed ||
      committed - start > this.bytes.length
    )
      return;
    const offset = start % this.bytes.length;
    const n = Math.min(length, this.bytes.length - offset);
    const copy = new Uint8Array(length);
    copy.set(this.bytes.subarray(offset, offset + n));
    copy.set(this.bytes.subarray(0, length - n), n);
    // The producer can commit unrelated appends during a read. Only reject if
    // a write could have reached this range. Worker queue credits prevent this.
    if (Number(Atomics.load(this.header, 2)) - start > this.bytes.length) return;
    this.cursor = start + length;
    return copy;
  }
}
