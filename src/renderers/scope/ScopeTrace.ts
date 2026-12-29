import type { RingBuffer } from '../../core/telemetry/RingBuffer';

// Cache the aligned interior in data coordinates. A pan or a new auto-range only
// changes the transform. At 50 kHz the two partial edges change every batch.
function segment(ring: RingBuffer, channel: number, start: number, end: number, width: number, gpu: boolean) {
  const path = gpu ? undefined : new Path2D();
  const points: number[] = [],
    runs: number[] = [];
  const origin = ring.time(start);
  let min = Infinity,
    max = -Infinity,
    connected = false;
  ring.pyramid.query(channel, start, end, width, (i, v) => {
    if (v === undefined) {
      if (gpu && connected) runs.push(points.length / 2);
      connected = false;
      return;
    }
    min = Math.min(min, v);
    max = Math.max(max, v);
    const x = (ring.time(i) - origin) / 1e6;
    if (!path) points.push(x, v);
    else if (connected) path.lineTo(x, v);
    else path.moveTo(x, v);
    connected = true;
  });
  if (gpu && connected) runs.push(points.length / 2);
  return { start, end, origin, min, max, path, data: Float32Array.from(points), runs };
}
type Segment = ReturnType<typeof segment>;
export class ScopeTrace {
  private middle?: Segment;
  build(ring: RingBuffer, channel: number, first: number, width: number, end = ring.total, gpu = false) {
    // Group 16 L3 buckets so the main path survives many animation frames.
    const block = 16 * 4096;
    const lo = Math.ceil(first / block) * block;
    const hi = Math.floor(end / block) * block;
    if (hi - lo <= width * 512) {
      this.middle = undefined;
      return [segment(ring, channel, first, end, width, gpu)];
    }
    if (
      this.middle?.start !== lo ||
      !!this.middle.path === gpu ||
      this.middle.end !== hi ||
      this.middle.origin !== ring.time(lo)
    ) {
      this.middle = segment(ring, channel, lo, hi, width, gpu);
    }
    // Overlap by one sample to join paths, while retaining gaps at boundaries.
    const parts = [this.middle];
    if (first < lo) parts.push(segment(ring, channel, first, lo + 1, 1, gpu));
    if (hi < end) parts.push(segment(ring, channel, hi - 1, end, 1, gpu));
    return parts;
  }
}
