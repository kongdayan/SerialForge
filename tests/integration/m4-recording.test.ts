// @vitest-environment node
import { expect, it, vi, afterEach } from 'vitest';
import { crc16Modbus } from '../../src/core/protocol/checksum/crc';
import {
  encodeRecord,
  recoverSegmentedCapture,
  SegmentWriter,
  segmentLimit,
} from '../../src/core/recording/SegmentedCapture';
import {
  SessionRecorder,
  remainingStorage,
  recoveredCapture,
} from '../../src/core/recording/SessionRecorder';
import { genericSerialProfile } from '../../src/profiles/builtin/genericSerialProfile';
const enc = new TextEncoder(),
  dec = new TextDecoder();
const record = {
  recordType: 'rx' as const,
  sessionEpoch: 73,
  seq: 11,
  timestampUs: 1_800_000_000_000_020,
  payload: enc.encode('OK\r\n'),
};
afterEach(() => vi.unstubAllGlobals());
it('T12 stops at the first malformed or incomplete frame, retaining earlier segments and records', () => {
  const first = encodeRecord(record),
    second = encodeRecord({ ...record, seq: 12 }),
    last = encodeRecord({ ...record, seq: 13 });
  expect(first.slice(-2)).toEqual(crc16Modbus(first.subarray(0, -2)));
  expect(recoverSegmentedCapture(first)).toEqual([record]);
  for (let n = 0; n < last.length; n++) {
    const corrupt = last.slice();
    corrupt[n]! ^= 1;
    for (const tail of [corrupt, last.slice(0, n)]) {
      const result = recoverSegmentedCapture([first, Uint8Array.of(...second, ...tail), first]);
      if (!tail.length) expect(result).toHaveLength(3);
      else expect(result.map((r) => r.seq)).toEqual([11, 12]);
    }
  }
  const replay = recoveredCapture(
    Uint8Array.of(...first, ...second, ...last.slice(0, -1)),
    genericSerialProfile,
    'redacted',
  );
  expect(replay.packets).toHaveLength(2);
});
it('T16 masks before the sync handle sees bytes and rotates with an independent offset index', async () => {
  const disk = new Map<string, number[]>(),
    close = vi.fn(),
    flush = vi.fn();
  const frame = encodeRecord({ ...record, payload: enc.encode('{"password":"disk-secret"}') });
  const writer = new SegmentWriter(async (name) => {
    const bytes: number[] = [];
    disk.set(name, bytes);
    return {
      close,
      flush,
      write(data, opts) {
        const source = data as Uint8Array;
        expect(dec.decode(source)).not.toContain('disk-secret');
        const n = Math.min(7, source.length);
        for (let i = 0; i < n; i++) bytes[opts!.at! + i] = source[i]!;
        return n;
      },
    };
  }, frame.length * 2);
  expect(segmentLimit).toBe(16 * 1024 ** 2);
  for (let i = 0; i < 3; i++) await writer.append(frame);
  writer.close();
  expect(close).toHaveBeenCalledTimes(4);
  expect(flush).toHaveBeenCalledTimes(4);
  expect(disk.get('000001.idx')).toHaveLength(32);
  expect(disk.get('000002.idx')).toHaveLength(16);
  expect(recoverSegmentedCapture(Uint8Array.from(disk.get('000001.bin')!))).toHaveLength(2);
  expect(dec.decode(Uint8Array.from(disk.get('000002.bin')!))).not.toContain('disk-secret');
});
it('records typed events and honors raw opt-in and storage quota estimates', async () => {
  vi.stubGlobal('navigator', { storage: { estimate: async () => ({ quota: 900, usage: 123 }) } });
  expect(await remainingStorage()).toBe(777);
  for (const mode of ['redacted', 'raw'] as const) {
    const recorder = new SessionRecorder(4096, () => 42);
    recorder.start(genericSerialProfile, mode);
    for (const type of ['connect', 'reset', 'baud', 'trigger', 'drop', 'event', 'disconnect'] as const)
      recorder.record({ direction: 'event', timestampUs: 5, bytes: enc.encode('token=disk-secret') }, type);
    recorder.stop();
    const bytes = Uint8Array.from(recorder.memory.segments[0]!.flatMap((b) => [...b]));
    expect(dec.decode(bytes).includes('disk-secret')).toBe(mode === 'raw');
    expect(recoverSegmentedCapture(bytes).at(-1)).toMatchObject({
      recordType: 'disconnect',
      seq: 7,
      sessionEpoch: 42,
    });
  }
});
it('T16 suppresses custom profile secrets in nested JSON and unquoted text', () => {
  const profile = structuredClone(genericSerialProfile);
  profile.attributes.find((a) => a.id === 'net.auth')!.fields![1]!.key = 'accessCode';
  const recorder = new SessionRecorder();
  recorder.start(profile);
  for (const text of ['{"value":{"accessCode":"custom-secret"}}', 'accessCode=custom-secret with spaces'])
    recorder.record({ direction: 'rx', timestampUs: 1, bytes: enc.encode(text) });
  recorder.stop();
  for (const frame of recorder.memory.segments.flat())
    expect(dec.decode(frame)).not.toContain('custom-secret');
});
