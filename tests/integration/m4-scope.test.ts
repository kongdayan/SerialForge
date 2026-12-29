// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { SharedSlabRing } from '../../src/core/telemetry/SharedSlabRing';
import { RingBuffer } from '../../src/core/telemetry/RingBuffer';
import { PipelineBridge } from '../../src/workers/PipelineBridge';
import { TriggerEngine, measureCursors } from '../../src/renderers/scope/TriggerEngine';
import { analyzeFft } from '../../src/renderers/scope/FftAnalyzer';
import { parseAnsi } from '../../src/renderers/terminal/ansi';

afterEach(() => vi.unstubAllGlobals());
it('T08 publishes whole wrapped writes to independent cursors, detecting overwritten samples', () => {
  const ring = new SharedSlabRing(6),
    scope = new SharedSlabRing(ring.buffer),
    other = new SharedSlabRing(ring.buffer);
  ring.write(Uint8Array.of(1, 2, 3, 4));
  expect(scope.read(5)).toBeUndefined();
  expect(scope.read(3)).toEqual(Uint8Array.of(1, 2, 3));
  expect(other.read(1)).toEqual(Uint8Array.of(1));
  ring.write(Uint8Array.of(5, 6, 7, 8, 9));
  expect(scope.read(6)).toEqual(Uint8Array.of(4, 5, 6, 7, 8, 9));
  expect(other.read(1)).toBeUndefined();
  expect(other.read(2, 7)).toEqual(Uint8Array.of(8, 9));
  expect(scope.generation).toBe(4);
  expect(scope.committed).toBe(9);
});
it('T08 falls back with disabled SAB, non-isolated tabs and offline contexts', () => {
  vi.stubGlobal('crossOriginIsolated', true);
  expect(SharedSlabRing.supported()).toBe(true);
  vi.stubGlobal('location', { protocol: 'file:' });
  expect(SharedSlabRing.supported()).toBe(false);
  vi.stubGlobal('location', { protocol: 'https:' });
  vi.stubGlobal('crossOriginIsolated', false);
  expect(SharedSlabRing.supported()).toBe(false);
  vi.stubGlobal('SharedArrayBuffer', undefined);
  vi.stubGlobal('crossOriginIsolated', true);
  expect(SharedSlabRing.supported()).toBe(false);
  const accept = vi.fn();
  const bridge = new PipelineBridge(1, accept, vi.fn());
  bridge.push(new Uint8Array(new Float32Array([42, Infinity]).buffer), 10);
  expect(bridge.usingSharedMemory).toBe(false);
  expect(accept.mock.calls[0]?.[0].values[0]).toBe(42);
  bridge.close();
});
it.each(['rising', 'falling'] as const)(
  'holds the %s Single trigger until post-trigger data arrives',
  (edge) => {
    const ring = new RingBuffer(['x'], 16);
    const trigger = new TriggerEngine('Single', 0, edge, 0);
    const polarity = edge === 'rising' ? 1 : -1;
    const push = (v: number) => ring.push(ring.total * 10, { x: v * polarity }, ring.total + 1);
    push(-1);
    push(-0.5);
    push(0.5);
    expect(trigger.scan(ring, 20)).toBeUndefined();
    push(1);
    push(2);
    expect(trigger.scan(ring, 20)).toBe(20);
    expect(trigger.latched).toBe(true);
    push(-1);
    push(1);
    expect(trigger.scan(ring, 0)).toBeUndefined();
    trigger.arm(ring.total);
    push(-1);
    push(1);
    expect(trigger.scan(ring, 0)).toBe(80);
    expect(new TriggerEngine('Off', 0, edge, 0).scan(ring, 0)).toBeUndefined();
  },
);
it('measures signed delta, peak-to-peak and AC RMS over retained cursor samples', () => {
  const ring = new RingBuffer(['x'], 4);
  for (const v of [50, 1, 3, 1, 3]) ring.push(ring.total * 1000, { x: v }, 100 + ring.total);
  const snapshot = ring.snapshot();
  ring.clear();
  expect(snapshot.frameId(snapshot.nearest(1100))).toBe(101);
  expect(snapshot.findFrame(100)).toBe(-1);
  const m = measureCursors(snapshot, 0, 4000, 1000);
  expect(m).toMatchObject({ dt: 0.003, dy: -2, mean: 2, vpp: 2, rms: 1 });
  expect(m?.hz).toBeCloseTo(1000 / 3);
});
it.each([256, 512, 1024, 2048])('recovers 50 Hz with normalized Hann amplitude at N=%i', (n) => {
  const r = new RingBuffer(['a'], n);
  expect(() => analyzeFft(r, 0, n)).toThrow('样本不足');
  for (let i = 0; i < n; i++)
    r.push((i * 1e6) / 1280, { a: 5 + 3 * Math.sin((2 * Math.PI * 50 * i) / 1280) });
  const fft = analyzeFft(r, 0, n);
  expect(fft.frequency).toBeCloseTo(50);
  expect(fft.amplitude).toBeCloseTo(3, 3);
  r.timestamps[33]! += 300;
  expect(() => analyzeFft(r, 0, n)).toThrow('抖动');
  expect(analyzeFft(r, 0, n, n, 1280).frequency).toBeCloseTo(50);
});
it('renders SGR foreground and bold only, consuming OSC, DCS, C1 and terminal operations', () => {
  const spans = parseAnsi(
    '\x1b[0;32mI wifi\x1b[0m\x1b]8;;javascript:evil\x07\x1b[1;91mE\x1b[2J\x1bPsecret\x1b\\\x9b0m!',
  );
  expect(spans.map((s) => s.text).join('')).toBe('I wifiE!');
  expect(spans[0]?.color).toBeTruthy();
  expect(spans[1]).toMatchObject({ text: 'E', bold: true });
  expect(spans[1]?.color).not.toEqual(spans[0]?.color);
  expect(spans[2]?.color).toBeUndefined();
});
