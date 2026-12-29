// @vitest-environment node
import { it, expect, vi, afterEach } from 'vitest';
import { BoundedStreamDemuxer } from '../../src/core/protocol/demux/BoundedStreamDemuxer';
import { JustFloatParser } from '../../src/core/protocol/demux/vofa';
import { MemoryBudgetManager } from '../../src/core/telemetry/MemoryBudgetManager';
import { RingBuffer } from '../../src/core/telemetry/RingBuffer';
import { SessionRuntime } from '../../src/core/session/SessionRuntime';
import { GenericSerialSimulatorTransport } from '../../src/core/transport/simulator/GenericSerialSimulatorTransport';
import { genericSerialProfile as p } from '../../src/profiles/builtin/genericSerialProfile';
const binary = { ...p, enabledDemuxers: ['justfloat'], justFloatChannels: 4 };
afterEach(() => vi.useRealTimers());
it('parses FireWater only when selected, preserving missing lanes and mixed text', () => {
  const data = new TextEncoder().encode('ch: 1.5, , -2, NaN\n1,2,3,4\nOK\n1,2,3,4,5\n');
  expect(new BoundedStreamDemuxer().push(data)[0]?.samples).toBeUndefined();
  const frames = new BoundedStreamDemuxer({ ...p, enabledDemuxers: ['firewater'] }).push(data);
  expect(frames[0]!.samples).toEqual({ ch1: 1.5, ch3: -2 });
  expect(frames[1]!.samples).toEqual({ ch1: 1, ch2: 2, ch3: 3, ch4: 4 });
  expect(frames[2]!.ack).toBe(true);
  expect(frames[3]!.samples).toBeUndefined();
});
it.each(['ndjson', 'firewater'])('streams four %s channels and applies new reporting periods', async (mode) => {
  vi.useFakeTimers();
  const simulator = new GenericSerialSimulatorTransport();
  const session = new SessionRuntime(simulator, { ...p, enabledDemuxers: [mode, 'line-matcher'] }, 0);
  const lines: string[] = [];
  simulator.onChunk(({ bytes }) => lines.push(new TextDecoder().decode(bytes).trimEnd()));
  await session.connect();
  try {
    expect(lines).toEqual([
      'device/00:1A:2B:3C:4D:5E',
      'Auth node=gateway-01, token=********',
      'Connected to 192.168.1.100',
    ]);
    await vi.advanceTimersByTimeAsync(10);
    const samples = { ch1: 0.06, ch2: 12.75, ch3: -1, ch4: 0.1 };
    if (mode === 'firewater') expect(lines[3]).toBe('ch: 0.06, 12.75, -1, 0.1');
    else expect(JSON.parse(lines[3]!)).toEqual({ seq: 1, ts_us: 10000, ...samples });
    expect(session.logs.view('telemetry').at(0)?.samples).toEqual(samples);
    await session.command('uart.period', 'set', 50);
    await vi.advanceTimersByTimeAsync(149);
    expect(session.ring.total).toBe(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(session.ring.total).toBe(4);
    if (mode === 'ndjson') expect(JSON.parse(lines.at(-1)!)).toMatchObject({ seq: 4, ts_us: 160000 });
    expect(session.items['ch2.value']?.reportedValue).toBe(session.logs.view('telemetry').at(3)?.samples?.ch2);
  } finally {
    await session.disconnect();
  }
});
it('parses split JustFloat and non-finite gaps, enforcing the exact little-endian sentinel', () => {
  const data = new Uint8Array(new Float32Array([1, NaN, -Infinity, 4, Infinity]).buffer);
  const d = new BoundedStreamDemuxer(binary);
  const frames = Array.from(data, (b) => d.push(Uint8Array.of(b))).flat();
  expect(frames).toHaveLength(1);
  expect(frames[0]?.samples).toEqual({ ch1: 1, ch4: 4 });
  const parser = new JustFloatParser();
  const bad = data.slice();
  bad[19] = 0;
  expect(parser.push(bad).errors).toBe(1);
  parser.push(data);
  expect(parser.push(data).values[3]).toBe(4);
});
it('batches one second at 50 kHz and 1 MB/s into 100 terminal summaries', async () => {
  vi.useFakeTimers();
  const t = new GenericSerialSimulatorTransport(),
    s = new SessionRuntime(t, binary);
  await s.connect();
  try {
    await vi.advanceTimersByTimeAsync(1000);
    expect(s.metrics).toMatchObject({
      samplesPerSec: 50000,
      framesPerSec: 50000,
      rxBytesPerSec: 1000000,
      parseErrors: 0,
    });
    expect(s.ring.total).toBe(50000);
    expect(s.ring.time(42) - s.ring.time(41)).toBe(20);
    expect(s.logs.view('telemetry').length).toBe(100);
    expect(s.metrics.memoryBudgetUsedBytes).toBeLessThan(s.metrics.memoryBudgetLimitBytes);
  } finally {
    await s.disconnect();
  }
});
it('budgets both live and paused pools for desktop and mobile channel counts', () => {
  for (const mobile of [true, false]) {
    const m = new MemoryBudgetManager(4, mobile);
    expect(m.limitBytes).toBe((mobile ? 42 : 112) * 1024 ** 2);
    expect(new MemoryBudgetManager(32, mobile).capacity).toBeLessThan(m.capacity);
    const ring = new RingBuffer(['a', 'b', 'c', 'd'], m.capacity);
    expect(2 * ring.byteLength + m.logBytes + m.recordingBytes).toBeLessThan(m.limitBytes);
  }
});
it('orders extrema through three levels, preserves gaps and skips expired samples after wrap', () => {
  const ring = new RingBuffer(['x'], 4096);
  for (let i = 0; i < 4096; i++) ring.push(i, { x: i === 4 ? 20 : i === 10 ? -5 : 0 });
  for (let l = 0; l < 3; l++)
    expect(ring.pyramid.bucket(l, 0, 0)).toMatchObject({
      minIndex: 10,
      maxIndex: 4,
      min: -5,
      max: 20,
      count: 16 ** (l + 1),
    });
  const points: (number | undefined)[] = [];
  ring.pyramid.query(0, 0, 4096, 1, (_, v) => points.push(v));
  expect(points).toEqual([0, 20, -5, 0]);
  ring.push(4096, {});
  ring.push(4097, { x: 1 });
  const indices: number[] = [];
  ring.pyramid.query(0, 0, 4098, 10, (i, v) => {
    indices.push(i);
    points.push(v);
  });
  expect(indices[0]).toBe(2);
  expect(points.slice(-2)).toEqual([undefined, 1]);
  ring.clear();
  for (let i = 0; i < 16; i++) ring.push(i, { x: i === 1 ? -2 : i === 12 ? 7 : 0 });
  const snapshot = ring.snapshot();
  ring.clear();
  const values: number[] = [];
  snapshot.pyramid.query(0, 0, 16, 1, (_, v) => values.push(v!));
  expect(values).toEqual([0, -2, 7, 0]);
});
it('queries a million samples with bounded output and exact peak locations', () => {
  const r = new RingBuffer(['x'], 1000000);
  for (let i = 0; i < 1000000; i++) r.push(i, { x: i === 765432 ? 123 : 1 });
  let count = 0,
    peak = -1;
  r.pyramid.query(0, 0, r.total, 800, (i, v) => {
    count++;
    if (v === 123) peak = i;
  });
  expect(peak).toBe(765432);
  expect(count).toBeLessThan(3200);
});
