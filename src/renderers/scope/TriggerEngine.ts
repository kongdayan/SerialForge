import type { RingBuffer } from '../../core/telemetry/RingBuffer';
export type TriggerMode = 'Off' | 'Auto' | 'Normal' | 'Single';
export type Edge = 'rising' | 'falling';

export class TriggerEngine {
  private next = 0;
  private crossing?: number;
  latched = false;
  constructor(
    readonly mode: TriggerMode,
    readonly channel: number,
    readonly edge: Edge,
    readonly level: number,
  ) {}
  arm(from = 0) {
    this.next = from;
    this.crossing = undefined;
    this.latched = false;
  }
  // Only scan new samples. Wait for the right half of the window before
  // handing a shot to the renderer so Single never freezes on the edge.
  scan(ring: RingBuffer, postUs: number) {
    if (this.mode === 'Off' || this.latched) return;
    if (this.next > ring.total) this.arm();
    if (this.crossing != null && this.crossing < ring.time(ring.start)) this.crossing = undefined;
    this.next = Math.max(ring.start + 1, this.next);
    while (this.crossing == null && this.next < ring.total) {
      const i = this.next++;
      const a = ring.get(i - 1, this.channel),
        b = ring.get(i, this.channel);
      if (a == null || b == null) continue;
      if (this.edge === 'rising' ? a < this.level && b >= this.level : a > this.level && b <= this.level)
        this.crossing = ring.time(i);
    }
    if (this.crossing == null || !ring.length || ring.time(ring.total - 1) < this.crossing + postUs) return;
    const time = this.crossing;
    this.crossing = undefined;
    this.next = ring.total;
    this.latched = this.mode === 'Single';
    return time;
  }
}

export function measureCursors(ring: RingBuffer, channel: number, a: number, b: number) {
  const start = ring.nearest(a),
    end = ring.nearest(b);
  const first = ring.get(start, channel),
    last = ring.get(end, channel);
  if (first == null || last == null) return;
  let n = 0,
    mean = 0,
    m2 = 0,
    lo = Infinity,
    hi = -Infinity;
  for (let i = Math.min(start, end); i <= Math.max(start, end); i++) {
    const v = ring.get(i, channel);
    if (v == null) continue;
    const delta = v - mean;
    mean += delta / ++n;
    m2 += delta * (v - mean);
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const dt = Math.abs(ring.time(end) - ring.time(start)) / 1e6;
  return { dt, hz: dt ? 1 / dt : undefined, dy: last - first, mean, vpp: hi - lo, rms: Math.sqrt(m2 / n) };
}
