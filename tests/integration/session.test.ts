// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { SessionRuntime } from '../../src/core/session/SessionRuntime';
import { GenericSerialSimulatorTransport } from '../../src/core/transport/simulator/GenericSerialSimulatorTransport';
import { genericSerialProfile as profile } from '../../src/profiles/builtin/genericSerialProfile';
import {
  ProtocolTemplateEngine,
  compileManual,
  MASK,
} from '../../src/core/protocol/template/ProtocolTemplateEngine';
import { TxScheduler, Priority } from '../../src/core/transaction/TxScheduler';
import type { Value } from '../../src/profiles/schema/openThingSchema';

const engine = new ProtocolTemplateEngine();
const auth = profile.attributes.find((i) => i.id === 'net.auth')!;
const values: Record<string, Value> = {
  'ch1.gain': 1.25,
  'ch1.limit': -5.5,
  'uart.period': 50,
  'net.auth': { node: '楼 "A", lab \\01', token: 'p,a"ss\\word1' },
  'net.ip': '10.1.2.3',
};
afterEach(() => vi.useRealTimers());
it('defines four channels, eight attributes and two non-retryable actions', () => {
  expect(profile).toMatchObject({
    id: 'generic-uart', version: '2.0.0', dialect: 'at', encoding: 'utf-8', eol: 'CRLF',
    enabledDemuxers: ['ndjson', 'line-matcher'], justFloatChannels: 4,
  });
  expect(profile.channels.map((c) => c.path)).toEqual(['ch1', 'ch2', 'ch3', 'ch4']);
  expect(profile.attributes.map((a) => a.id)).toEqual([
    'ch1.value', 'ch1.gain', 'ch1.limit', 'ch2.value', 'uart.period', 'net.ip', 'net.auth', 'sys.ver',
  ]);
  expect(profile.attributes.filter((a) => a.access.includes('set')).map((a) => a.id).sort())
    .toEqual(Object.keys(values).sort());
  expect(profile.actions.map((a) => a.id)).toEqual(['sys.ping', 'sys.reset']);
  expect([...profile.attributes, ...profile.actions].map((a) => a.reg)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 16, 17]);
  for (const a of profile.actions) expect(a.transaction).toMatchObject({ retry: 0, idempotent: false });
});
describe.each(['at', 'kv', 'cli', 'ndjson'] as const)('%s closed loop', (dialect) => {
  it('boots, samples, sends every operation byte-for-byte and masks credentials', async () => {
    vi.useFakeTimers();
    const transport = new GenericSerialSimulatorTransport();
    const write = vi.spyOn(transport, 'write');
    const runtime = new SessionRuntime(transport, profile, 0);
    await runtime.connect();
    try {
      expect(runtime.logs.view().at(0)?.text).toBe('device/00:1A:2B:3C:4D:5E');
      expect(runtime.logs.view().at(1)?.text).toContain('Auth node=gateway-01, token=');
      expect(runtime.items['net.ip']!.reportedValue).toBe('192.168.1.100');
      await vi.advanceTimersByTimeAsync(1000);
      expect(runtime.ring.total).toBe(100);
      expect(runtime.ring.validity[99]).toBe(15);
      expect(runtime.metrics.samplesPerSec).toBe(100);
      transport.injectStepPulse();
      await vi.advanceTimersByTimeAsync(10);
      expect(runtime.ring.get(100, 0)).toBeCloseTo(5.06);
      expect(runtime.items['ch1.value']!.reportedValue).toBe(5.06);
      let seq = 0;
      async function send(packet: ReturnType<typeof engine.compile>) {
        const snapshot = packet.bytes;
        expect(Object.isFrozen(packet)).toBe(true);
        packet.bytes.fill(0);
        await runtime.send(packet);
        expect(write.mock.calls.at(-1)![0]).toEqual(snapshot);
        expect(new TextDecoder().decode(snapshot)).toBe(packet.previewText);
        expect(snapshot.length).toBe(packet.byteLength);
        expect(runtime.items[packet.id!]!.txStatus).toBe('synced');
      }
      for (const item of profile.attributes) {
        if (item.access.includes('set')) {
          const packet = engine.compile({
            item,
            dialect,
            operation: 'set',
            value: values[item.id],
            seq: ++seq,
          });
          if (item === auth) {
            expect(packet.redactedPreviewText).toContain(MASK);
            expect(packet.redactedPreviewText).not.toContain('word1');
            expect(packet.previewText).toContain('word1');
          }
          await send(packet);
        }
        await send(engine.compile({ item, dialect, operation: 'get', seq: ++seq }));
        const reported = runtime.items[item.id]!.reportedValue;
        expect(reported).toBeDefined();
        if (item === auth) expect(reported).toEqual({ node: '楼 "A", lab \\01' });
        else if (values[item.id] !== undefined) expect(reported).toEqual(values[item.id]);
      }
      for (const item of profile.actions) {
        await send(engine.compile({ item, dialect, operation: 'exec', seq: ++seq }));
      }
      await vi.advanceTimersByTimeAsync(100);
      expect(runtime.ring.total).toBe(111);
      expect(runtime.items['ch1.value']!.reportedValue).toBeCloseTo(0.64);
      await send(engine.compile({ item: profile.attributes[1]!, dialect, operation: 'get', seq: ++seq }));
      expect(runtime.items['ch1.gain']!.reportedValue).toBe(1);
      const logs = runtime.logs.view('log');
      for (let i = 0; i < logs.length; i++) {
        expect(logs.at(i)!.text).not.toContain('word1');
        expect(new TextDecoder().decode(logs.at(i)!.rawBytes)).not.toContain('word1');
      }
    } finally {
      await runtime.disconnect();
    }
    expect(runtime.sessionEpoch).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
  });
});
it('cancels a pending action, ignores stale callbacks and never retries a side effect', async () => {
  vi.useFakeTimers();
  const t = new GenericSerialSimulatorTransport();
  const chunks = vi.spyOn(t, 'onChunk');
  const write = vi.spyOn(t, 'write').mockResolvedValue();
  const s = new SessionRuntime(t, profile, 0);
  await s.connect();
  const packet = engine.compile({ item: profile.actions[1]!, dialect: 'at', operation: 'exec' });
  const timeout = expect(s.send(packet)).rejects.toThrow('超时');
  await vi.advanceTimersByTimeAsync(1200);
  await timeout;
  expect(write).toHaveBeenCalledOnce();
  const pending = expect(s.send(packet)).rejects.toThrow();
  await s.disconnect();
  await pending;
  await s.connect();
  chunks.mock.calls[0]![0]({
    sessionEpoch: 1,
    hostRxTimeUs: 0,
    bytes: new TextEncoder().encode('ch1.gain=999\r\n'),
  });
  expect(s.items['ch1.gain']!.reportedValue).toBeUndefined();
  await s.disconnect();
});
it('paces atomic writes and prioritizes terminal input over coalesced sliders and polling', async () => {
  vi.useFakeTimers();
  const sent: string[] = [];
  let inFlight = 0;
  const scheduler = new TxScheduler(async (p) => {
    expect(++inFlight).toBe(1);
    sent.push(p.previewText);
    await new Promise((r) => setTimeout(r, 5));
    inFlight--;
  }, 20);
  const send = (s: string, p: Priority) => scheduler.enqueue(compileManual(s, 'ASCII', 'NONE'), p);
  const results = Promise.all([
    send('a', Priority.Get),
    send('b', Priority.PollAll),
    send('c', Priority.Live),
    send('d', Priority.Live),
    send('e', Priority.Terminal),
    send('f', Priority.Background),
  ]);
  await vi.advanceTimersByTimeAsync(24);
  expect(sent).toEqual(['a']);
  await vi.advanceTimersByTimeAsync(100);
  expect(sent).toEqual(['a', 'e', 'd', 'b']);
  expect(await results).toEqual(['sent', 'sent', 'superseded', 'sent', 'sent', 'dropped']);
});

it('separates a draft from a pending write and commits only the matching response and acknowledgement', async () => {
  class Delayed extends GenericSerialSimulatorTransport {
    async write() {}
    reply(text: string) {
      this.receive(new TextEncoder().encode(text + '\r\n'));
    }
  }
  const t = new Delayed();
  const s = new SessionRuntime(t, profile, 0);
  await s.connect();
  try {
    const item = profile.attributes[1]!;
    const state = s.items[item.id]!;
    state.draftValue = 3;
    t.reply('+CH1_GAIN:1');
    const pending = s.send(engine.compile({ item, dialect: 'at', operation: 'set', value: 2 }));
    t.reply('+CH1_GAIN:2');
    expect(state).toMatchObject({ draftValue: 3, pendingValue: 2, reportedValue: 1, txStatus: 'pending' });
    t.reply('ERROR:failed');
    await expect(pending).rejects.toThrow();
    expect(state).toMatchObject({ draftValue: 3, reportedValue: 1, txStatus: 'error' });
    const next = s.send(engine.compile({ item, dialect: 'ndjson', operation: 'set', value: 3, seq: 10 }));
    t.reply('{"id":"ch1.gain","seq":9,"ok":true,"value":20}');
    expect(state.reportedValue).toBe(1);
    t.reply('{"id":"ch1.gain","seq":10,"ok":true,"value":3}');
    await next;
    expect(state).toMatchObject({ reportedValue: 3, pendingValue: undefined, txStatus: 'synced' });
  } finally {
    await s.disconnect();
  }
});
