// @vitest-environment node
import { it, expect, vi, afterEach } from 'vitest';
import { crc16Modbus, crc16CcittFalse, crc8, sum8, xorChecksum } from '../../src/core/protocol/checksum/crc';
import { formatHexBytes, parseHexBytes } from '../../src/core/protocol/hex';
import { TypedRxMatcher, synthesizeRxTemplate } from '../../src/core/protocol/matcher/TypedRxMatcher';
import { TextCodec, encodeText } from '../../src/core/protocol/encoding/textCodec';
import { BoundedStreamDemuxer } from '../../src/core/protocol/demux/BoundedStreamDemuxer';
import {
  ProtocolTemplateEngine,
  compileManual,
} from '../../src/core/protocol/template/ProtocolTemplateEngine';
import { SessionRuntime } from '../../src/core/session/SessionRuntime';
import { SmartScaleSimulatorTransport } from '../../src/core/transport/simulator/SmartScaleSimulatorTransport';
import { smartScaleProfile as p } from '../../src/profiles/builtin/smartScaleProfile';
import { commands, protocolHeader, protocolMarkdown } from '../../src/features/protocol-playground/firmware';
const engine = new ProtocolTemplateEngine();
afterEach(() => vi.useRealTimers());
it('checks standard wire byte order, all packing tokens, and rejects silent truncation', () => {
  expect(formatHexBytes(crc16Modbus(parseHexBytes('AA55010001')))).toBe('BD D4');
  const check = encodeText('123456789');
  expect(
    [crc16Modbus, crc16CcittFalse, crc8, xorChecksum, sum8].map((fn) => formatHexBytes(fn(check))),
  ).toEqual(['37 4B', '29 B1', 'F4', '31', 'DD']);
  const item = { ...p.attributes[1]!, min: undefined, max: undefined };
  const compile = (set: string, value: number) =>
    engine.compile({ dialect: 'hex', operation: 'set', item, templates: { set }, value }).hexPreview;
  expect(compile('{{u8 value}} {{u16le value}} {{u16be value}} {{u32le value}} {{utf8 value}}', 1)).toBe(
    '01 01 00 00 01 01 00 00 00 31',
  );
  expect(compile('{{i16le value}} {{i16be value}} {{i32le value}}', -2)).toBe('FE FF FF FE FE FF FF FF');
  expect(compile('{{f32be value}} {{f32le value}}', 1)).toBe('3F 80 00 00 00 00 80 3F');
  for (const [type, v] of [
    ['u8', 256],
    ['i16be', 32768],
    ['i32le', -2147483649],
    ['u16le', 0.1],
    ['u32le', -1],
    ['f32be', 1e40],
    ['f32le', 1e-50],
  ] as const)
    expect(() => compile('{{' + type + ' value}}', v)).toThrow();
  expect(() => compile('01 {{crc8}} FF', 1)).toThrow();
});
it('closes every binary operation over the simulator and rejects bad CRC', async () => {
  const profile = { ...p, dialect: 'hex' as const };
  const transport = new SmartScaleSimulatorTransport();
  const session = new SessionRuntime(transport, profile, 0);
  await session.connect();
  try {
    transport.injectTestLoad(500);
    const requests = commands(profile);
    expect(requests[0]!.packet.hexPreview).toBe('AA 55 01 00 01 BD D4');
    expect(requests).toHaveLength(27);
    for (const { packet } of requests.sort(
      (a, b) => Number(a.item.id === 'weight.tare') - Number(b.item.id === 'weight.tare'),
    )) {
      expect(await session.send(packet)).toBe('sent');
      expect(session.items[packet.id!]!.txStatus).toBe('synced');
    }
    await transport.write(parseHexBytes('AA 55 01 00 01 BD D5'));
    const view = session.logs.view();
    expect(view.at(view.length - 1)?.ack).toBe(false);
  } finally {
    await session.disconnect();
  }
});
it.each(['at', 'cli', 'kv', 'ndjson', 'hex'] as const)(
  'exports all operations as %s examples and C table entries',
  (dialect) => {
    const profile = { ...p, dialect };
    const md = protocolMarkdown(profile),
      h = protocolHeader(profile);
    expect(md.match(/TX bytes/g)).toHaveLength(27);
    expect(md.match(/RX bytes/g)).toHaveLength(27);
    for (const item of [...profile.attributes, ...profile.actions]) {
      expect(h).toContain('"' + item.id + '"');
      expect(md).toContain(item.id);
    }
    expect(h).toContain('sf_parse');
  },
);
it('matches typed captures linearly with literal bindings, escaped quotes and strict input domains', () => {
  const match = (template: string, line: string) => new TypedRxMatcher(template).match(line);
  expect(match('+{{key}}:{{number:value}}', '+W:1e-2')).toEqual({ key: 'W', value: 0.01 });
  expect(match('{{id}}={{int:value}}', 'a.b=-99')).toEqual({ id: 'a.b', value: -99 });
  expect(match('TEMP={{number:temp}} HUMI={{number:humi}}', 'TEMP=-3.7 HUMI=50')).toEqual({
    temp: -3.7,
    humi: 50,
  });
  expect(match('{{word:name}}/{{uint:n}}/{{bool:ok}}/{{hex:h}}', 'a/3/true/0xff')).toEqual({
    name: 'a',
    n: 3,
    ok: true,
    h: 255,
  });
  expect(match('{{quoted:q}},{{rest:reason}}', '"a,\\"b",two words')).toEqual({
    q: 'a,"b',
    reason: 'two words',
  });
  for (const [type, bad] of [
    ['ipv4', '256.1.2.3'],
    ['mac', 'aa:bb'],
    ['number', 'Infinity'],
    ['uint', '-1'],
    ['number', '1.2.3'],
    ['int', '9.2'],
  ])
    expect(match('{{' + type + ':v}}', bad!)).toBeNull();
  expect(match('A{{rest:v}}B', 'A'.repeat(65536))).toBeNull();
  expect(() => new TypedRxMatcher('{{int:x}}{{uint:y}}')).toThrow();
  for (const [line, slice, type] of [
    ['+WEIGHT_SCALE:1.0500', '1.0500', 'number'],
    ['Connected to 192.168.31.104', '192.168.31.104', 'ipv4'],
    ['device/AB:CD:EF:01:02:03', 'AB:CD:EF:01:02:03', 'mac'],
  ] as const) {
    const t = synthesizeRxTemplate(line, { start: line.indexOf(slice), end: line.length });
    expect(t).toBe(line.replace(slice, '{{' + type + ':value}}'));
    expect(match(t, line)).toBeTruthy();
  }
});
class Device extends SmartScaleSimulatorTransport {
  async write() {}
  reply(s: string) {
    this.receive(encodeText(s + '\n'));
  }
}
it('routes custom response, success, error and independent unsolicited reports', async () => {
  const profile = structuredClone(p);
  const item = profile.attributes[1]!;
  item.rx = {
    response: 'R {{key}} {{number:value}}',
    success: 'DONE',
    error: 'NO {{rest:why}}',
    unsolicited: 'LIVE {{number:value}}',
  };
  const t = new Device(),
    s = new SessionRuntime(t, profile, 0);
  await s.connect();
  try {
    const req = engine.compile({ dialect: 'at', item, operation: 'get' });
    const state = s.items[item.id]!;
    const sent = s.send(req);
    t.reply('LIVE 5');
    t.reply('OK');
    t.reply('R WEIGHT_SCALE 8');
    expect(state).toMatchObject({ txStatus: 'pending', reportedValue: 5 });
    t.reply('DONE');
    await sent;
    expect(state.reportedValue).toBe(8);
    const failed = s.send(req);
    t.reply('NO bad argument');
    await expect(failed).rejects.toThrow('执行失败');
    expect(state.reportedValue).toBe(8);
  } finally {
    await s.disconnect();
  }
});
it('waits for a fresh quiet period after a late OK and drops busy background polls', async () => {
  vi.useFakeTimers();
  const t = new Device(),
    s = new SessionRuntime(t, p, 0);
  const spy = vi.spyOn(t, 'write');
  await s.connect();
  const packet = engine.compile({ dialect: 'at', item: p.actions[2]!, operation: 'exec' });
  const timeout = expect(s.send(packet)).rejects.toThrow('超时');
  const next = s.send(packet);
  s.setPolling(250, () => packet);
  await vi.advanceTimersByTimeAsync(1120);
  t.reply('OK');
  await vi.advanceTimersByTimeAsync(140);
  expect(spy).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(15);
  await timeout;
  expect(spy).toHaveBeenCalledTimes(2);
  expect(s.items[packet.id!]!.txStatus).toBe('pending');
  t.reply('OK');
  await next;
  await vi.advanceTimersByTimeAsync(250);
  expect(spy).toHaveBeenCalledTimes(3);
  await s.disconnect();
  expect(vi.getTimerCount()).toBe(0);
});
it('encodes GBK, streams split characters, resets on session boundaries and rejects unsupported characters', () => {
  const codec = new TextCodec('gbk');
  const bytes = codec.encode('中文');
  expect(formatHexBytes(bytes)).toBe('D6 D0 CE C4');
  expect(codec.decode(bytes.slice(0, 1))).toBe('');
  expect(codec.decode(bytes.slice(1))).toBe('中文');
  codec.decode(bytes.slice(0, 1));
  codec.reset();
  expect(codec.decode(bytes)).toBe('中文');
  expect(() => codec.encode('中文🚀')).toThrow('🚀');
  expect(() => encodeText('中', 'ascii')).toThrow();
  expect(() => new TextCodec('ascii').decode(bytes)).toThrow();
  const d = new BoundedStreamDemuxer({ ...p, encoding: 'gbk' });
  expect(d.push(bytes.slice(0, 3))).toHaveLength(0);
  expect(d.push(Uint8Array.of(0xc4, 10))[0]?.text).toBe('中文');
  expect(compileManual('中文', 'ASCII', 'LF', 'gbk').hexPreview).toBe('D6 D0 CE C4 0A');
});
