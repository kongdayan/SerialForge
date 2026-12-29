import type { RingBuffer } from '../../core/telemetry/RingBuffer';

// Cache the aligned interior in data coordinates. A pan or a new auto-range only
// changes the transform. At 50 kHz the two partial edges change every batch.
function segment(ring: RingBuffer, channel: number, start: number, end: number, width: number) {
  const path = new Path2D();
  const origin = ring.time(start);
  let min = Infinity,
    max = -Infinity,
    connected = false;
  ring.pyramid.query(channel, start, end, width, (i, v) => {
    if (v === undefined) {
      connected = false;
      return;
    }
    min = Math.min(min, v);
    max = Math.max(max, v);
    const x = (ring.time(i) - origin) / 1e6;
    if (connected) path.lineTo(x, v);
    else path.moveTo(x, v);
    connected = true;
  });
  return { start, end, origin, min, max, path };
}
type Segment = ReturnType<typeof segment>;
export class ScopeTrace {
  private middle?: Segment;
  build(ring: RingBuffer, channel: number, first: number, width: number) {
    // Group 16 L3 buckets so the main path survives many animation frames.
    const block = 16 * 4096;
    const lo = Math.ceil(first / block) * block;
    const hi = Math.floor(ring.total / block) * block;
    if (hi - lo <= width * 512) {
      this.middle = undefined;
      return [segment(ring, channel, first, ring.total, width)];
    }
    if (this.middle?.start !== lo || this.middle.end !== hi || this.middle.origin !== ring.time(lo)) {
      this.middle = segment(ring, channel, lo, hi, width);
    }
    // Overlap by one sample to join paths, while retaining gaps at boundaries.
    const parts = [this.middle];
    if (first < lo) parts.push(segment(ring, channel, first, lo + 1, 1));
    if (hi < ring.total) parts.push(segment(ring, channel, hi - 1, ring.total, 1));
    return parts;
  }
}
