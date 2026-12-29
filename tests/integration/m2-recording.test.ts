// @vitest-environment node
import { it, expect, vi, afterEach } from 'vitest';
import {
  SessionRecorder,
  exportCapture,
  parseCapture,
  telemetryCsv,
} from '../../src/core/recording/SessionRecorder';
import { ReplayTransport, demoCapture, type Faults } from '../../src/core/transport/replay/ReplayTransport';
import { genericSerialProfile as profile } from '../../src/profiles/builtin/genericSerialProfile';
import { encodeProfileHash, decodeProfileHash } from '../../src/profiles/urlCodec';
import {
  compileManual,
  ProtocolTemplateEngine,
  defaults,
} from '../../src/core/protocol/template/ProtocolTemplateEngine';
import { SessionRuntime } from '../../src/core/session/SessionRuntime';
import { GenericSerialSimulatorTransport } from '../../src/core/transport/simulator/GenericSerialSimulatorTransport';
import { RingBuffer } from '../../src/core/telemetry/RingBuffer';

afterEach(() => vi.useRealTimers());
it('limits profile expansion, checks schema and shares templates without runtime state', async () => {
  const source = {
    ...profile,
    templates: { at: { ...defaults.at, get: 'READ {{key}}' } },
    secret: 'do-not-share',
    draftValue: 5,
    attributes: profile.attributes.map((a) => ({
      ...a,
      draftValue: 'do-not-share',
      rx: { response: 'R {{key}} {{number:value}}' },
    })),
  };
  const hash = await encodeProfileHash(source);
  expect(hash).toMatch(/^#profile=[\w-]+$/);
  const decoded = await decodeProfileHash(hash);
  expect(decoded.templates).toEqual(source.templates);
  expect(decoded.attributes[0]!.rx).toEqual(source.attributes[0]!.rx);
  expect(JSON.stringify(decoded)).not.toContain('do-not-share');
  expect(decoded.attributes.find((a) => a.id === 'net.auth')!.fields![1]!.secret).toBe(true);
  const compressed = async (s: string) => {
    const stream = new Blob([s]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return (
      '#profile=' +
      btoa(String.fromCharCode(...new Uint8Array(await new Response(stream).arrayBuffer())))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '')
    );
  };
  await expect(decodeProfileHash(await compressed('x'.repeat(1048576)))).rejects.toThrow('128 KiB');
  await expect(decodeProfileHash('#profile=' + 'A'.repeat(50000))).rejects.toThrow('32 KiB');
  await expect(decodeProfileHash(await compressed('{"schemaVersion":1}'))).rejects.toThrow();
});
it.each(['redacted', 'raw'] as const)(
  'round trips %s sessions with RX, TX and events and explicit disclosure only in raw mode',
  async (mode) => {
    const s = new SessionRuntime(new GenericSerialSimulatorTransport(), profile, 0);
    s.recorder.start(profile, mode);
    await s.connect();
    const item = profile.attributes.find((a) => a.id === 'net.auth')!;
    const value = { node: 'my lab', token: 'very-secret' };
    await s.send(new ProtocolTemplateEngine().compile({ item, operation: 'set', dialect: 'at', value }));
    await s.disconnect();
    const capture = s.recorder.capture!;
    const archive = exportCapture(capture);
    const parsed = parseCapture(archive);
    expect(parsed).toEqual(capture);
    const tx = parsed.packets.find((p) => p.direction === 'tx')!;
    expect(new TextDecoder().decode(tx.bytes).includes(value.token)).toBe(mode === 'raw');
    expect(parsed.packets.some((p) => p.direction === 'rx')).toBe(true);
    expect(parsed.packets.at(-1)?.direction).toBe('event');
    expect(exportCapture(parsed, 'jsonl').split('\n')).toHaveLength(capture.packets.length);
    expect(exportCapture(parsed, 'csv')).toContain('timestamp_us,direction,hex');
    const replay = new ReplayTransport(parsed),
      r = new SessionRuntime(replay);
    await r.connect();
    while (replay.position < replay.length) replay.step();
    expect(r.items['net.auth']?.reportedValue).toEqual({ node: 'my lab' });
    await r.disconnect();
  },
);
it('bounds capture, validates external archives and exports missing samples as blank CSV fields', () => {
  const recorder = new SessionRecorder(100);
  recorder.start(profile);
  const packet = { direction: 'rx' as const, timestampUs: 1, bytes: Uint8Array.of(65) };
  recorder.record(packet);
  recorder.record(packet);
  expect(recorder.full).toBe(true);
  expect(recorder.capture?.packets).toHaveLength(1);
  expect(() =>
    parseCapture(JSON.stringify({ version: 1, ...demoCapture, packets: [{ direction: 'bad' }] })),
  ).toThrow();
  const ring = new RingBuffer(['x', 'y'], 2);
  ring.push(1, { x: 1 });
  ring.push(2, { x: 2 });
  ring.push(3, { y: 3 });
  expect(telemetryCsv(ring)).toBe('timestamp_us,x,y\n2,2,\n3,,3');
});
it('replays deterministically with fragment, coalesce, drop and corrupt combinations and forbids TX', async () => {
  vi.useFakeTimers();
  async function run(faults: Partial<Faults>) {
    const t = new ReplayTransport();
    Object.assign(t.faults, faults);
    await t.connect();
    const chunks: Uint8Array[] = [];
    t.onChunk((c) => chunks.push(c.bytes));
    t.setSpeed(10);
    t.play();
    await vi.advanceTimersByTimeAsync(1300);
    expect(t.playing).toBe(false);
    expect(t.position).toBe(t.length);
    await t.disconnect();
    return { bytes: chunks.flatMap((b) => Array.from(b)), count: chunks.length, dropped: t.dropped };
  }
  const clean = await run({});
  const fragments = await run({ fragment: true });
  expect(fragments.bytes).toEqual(clean.bytes);
  expect(fragments.count).toBeGreaterThan(clean.count);
  const combined = await run({ coalesce: true });
  expect(combined.bytes).toEqual(clean.bytes);
  expect(combined.count).toBeLessThan(clean.count);
  const corrupt = await run({ corrupt: true });
  expect(corrupt.bytes).not.toEqual(clean.bytes);
  const faults = { drop: true, fragment: true, coalesce: true, corrupt: true };
  const first = await run(faults);
  expect(first.dropped).toBeGreaterThan(0);
  expect(await run(faults)).toEqual(first);
  const t = new ReplayTransport(),
    s = new SessionRuntime(t);
  await s.connect();
  t.play();
  t.pause();
  await vi.advanceTimersByTimeAsync(1000);
  expect(t.position).toBe(1);
  t.step();
  expect(t.position).toBe(2);
  await expect(t.write(Uint8Array.of(1))).rejects.toThrow('只读');
  const write = vi.spyOn(t, 'write');
  await expect(s.send(compileManual('AT', 'ASCII', 'LF'))).rejects.toThrow('只读');
  expect(write).not.toHaveBeenCalled();
  await s.disconnect();
  expect(vi.getTimerCount()).toBe(0);
});
it('steps a single complete JustFloat frame across recorded transfer boundaries', async () => {
  const data = new Uint8Array(new Float32Array([1, 2, 3, 4, Infinity, 5, 6, 7, 8, Infinity]).buffer);
  const replay = new ReplayTransport({
    mode: 'raw',
    profile: { ...profile, enabledDemuxers: ['justfloat'] },
    packets: [data.slice(0, 13), data.slice(13)].map((bytes, i) => ({
      bytes,
      direction: 'rx',
      timestampUs: 1000 + i * 20,
    })),
  });
  const session = new SessionRuntime(replay, replay.capture.profile);
  await session.connect();
  replay.step();
  expect(session.ring.length).toBe(1);
  expect(session.ring.get(0, 0)).toBe(1);
  replay.step();
  expect(session.ring.get(1, 0)).toBe(5);
  await session.disconnect();
});
it('reassembles raw text transfers for stepping and uses capture timestamps independent of playback speed', async () => {
  const packets = ['OK\r', '\nR', 'EAD\nDONE\n'].map((s, i) => ({
    direction: 'rx' as const,
    timestampUs: 1000 + i * 50,
    bytes: new TextEncoder().encode(s),
  }));
  const t = new ReplayTransport({ mode: 'raw', profile, packets });
  const received: string[] = [];
  t.onChunk((c) => received.push(c.hostRxTimeUs + ' ' + new TextDecoder().decode(c.bytes)));
  await t.connect();
  t.setSpeed(10);
  t.step();
  t.step();
  t.step();
  expect(received).toEqual(['1050 OK\r\n', '1100 READ\n', '1100 DONE\n']);
  await t.disconnect();
});
