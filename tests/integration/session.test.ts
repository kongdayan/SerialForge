// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { SessionRuntime } from '../../src/core/session/SessionRuntime';
import { SmartScaleSimulatorTransport } from '../../src/core/transport/simulator/SmartScaleSimulatorTransport';
import { smartScaleProfile as profile } from '../../src/profiles/builtin/smartScaleProfile';
import {
  ProtocolTemplateEngine,
  compileManual,
  MASK,
} from '../../src/core/protocol/template/ProtocolTemplateEngine';
import { TxScheduler, Priority } from '../../src/core/transaction/TxScheduler';
import type { Value } from '../../src/profiles/schema/openThingSchema';

const engine = new ProtocolTemplateEngine();
const wifi = profile.attributes.find((i) => i.id === 'wifi.config')!;
const values: Record<string, Value> = {
  'weight.scale': 1.25,
  'weight.offset': -5.5,
  'sleep.threshold': 12500,
  'wifi.config': { ssid: '楼 "A", lab \\5G', pwd: 'p,a"ss\\word1' },
  'server.ip': '10.1.2.3',
  'server.name': 'lab.example',
  'sys.loglevel': 'DEBUG',
};
afterEach(() => vi.useRealTimers());
it('migrates every legacy command with a unique clean id and safe actions', () => {
  expect(profile.attributes).toHaveLength(15);
  expect(profile.attributes.filter((a) => a.access.includes('set'))).toHaveLength(7);
  expect(profile.actions).toHaveLength(5);
  expect(JSON.stringify(profile)).not.toContain('#TODO');
  for (const a of profile.actions) expect(a.transaction).toMatchObject({ retry: 0, idempotent: false });
});
describe.each(['at', 'kv', 'cli', 'ndjson'] as const)('%s closed loop', (dialect) => {
  it('boots, samples, sends every operation byte-for-byte and masks credentials', async () => {
    vi.useFakeTimers();
    const transport = new SmartScaleSimulatorTransport();
    const write = vi.spyOn(transport, 'write');
    const runtime = new SessionRuntime(transport, profile, 0);
    await runtime.connect();
    try {
      expect(runtime.items['wifi.mac']!.reportedValue).toBe('A0:B7:65:FE:12:04');
      expect(runtime.items['wifi.ip']!.reportedValue).toBe('192.168.31.104');
      await vi.advanceTimersByTimeAsync(1000);
      expect(runtime.ring.total).toBe(100);
      expect(runtime.ring.validity[99]).toBe(15);
      expect(runtime.metrics.samplesPerSec).toBe(100);
      transport.injectTestLoad(500);
      await vi.advanceTimersByTimeAsync(160);
      expect(runtime.ring.get(115, 0)).toBeGreaterThan(600);
      await vi.advanceTimersByTimeAsync(2200);
      expect(runtime.ring.get(335, 0)).toBeCloseTo(500, 0);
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
          if (item === wifi) {
            expect(packet.redactedPreviewText).toContain(MASK);
            expect(packet.redactedPreviewText).not.toContain('word1');
            expect(packet.previewText).toContain('word1');
          }
          await send(packet);
        }
        await send(engine.compile({ item, dialect, operation: 'get', seq: ++seq }));
        const reported = runtime.items[item.id]!.reportedValue;
        expect(reported).toBeDefined();
        if (item === wifi) expect(reported).toEqual({ ssid: '楼 "A", lab \\5G' });
        else if (values[item.id] !== undefined) expect(reported).toEqual(values[item.id]);
      }
      for (const item of [...profile.actions].sort((a) => (a.id === 'weight.tare' ? 1 : -1))) {
        await send(engine.compile({ item, dialect, operation: 'exec', seq: ++seq }));
      }
      await vi.advanceTimersByTimeAsync(100);
      expect(runtime.items['weight.value']!.reportedValue).toBeCloseTo(0, 0);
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
  const t = new SmartScaleSimulatorTransport();
  const chunks = vi.spyOn(t, 'onChunk');
  const write = vi.spyOn(t, 'write').mockResolvedValue();
  const s = new SessionRuntime(t, profile, 0);
  await s.connect();
  const packet = engine.compile({ item: profile.actions[2]!, dialect: 'at', operation: 'exec' });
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
    bytes: new TextEncoder().encode('weight.scale=999\r\n'),
  });
  expect(s.items['weight.scale']!.reportedValue).toBeUndefined();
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
  class Delayed extends SmartScaleSimulatorTransport {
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
    t.reply('+WEIGHT_SCALE:1');
    const pending = s.send(engine.compile({ item, dialect: 'at', operation: 'set', value: 2 }));
    t.reply('+WEIGHT_SCALE:2');
    expect(state).toMatchObject({ draftValue: 3, pendingValue: 2, reportedValue: 1, txStatus: 'pending' });
    t.reply('ERROR:failed');
    await expect(pending).rejects.toThrow();
    expect(state).toMatchObject({ draftValue: 3, reportedValue: 1, txStatus: 'error' });
    const next = s.send(engine.compile({ item, dialect: 'ndjson', operation: 'set', value: 3, seq: 10 }));
    t.reply('{"id":"weight.scale","seq":9,"ok":true,"value":20}');
    expect(state.reportedValue).toBe(1);
    t.reply('{"id":"weight.scale","seq":10,"ok":true,"value":3}');
    await next;
    expect(state).toMatchObject({ reportedValue: 3, pendingValue: undefined, txStatus: 'synced' });
  } finally {
    await s.disconnect();
  }
});
