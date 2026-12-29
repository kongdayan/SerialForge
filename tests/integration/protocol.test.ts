// @vitest-environment node
import { it, expect } from 'vitest';
import { BoundedStreamDemuxer } from '../../src/core/protocol/demux/BoundedStreamDemuxer';
import { RingBuffer, FrameStore } from '../../src/core/telemetry/RingBuffer';
import {
  ProtocolTemplateEngine,
  compileManual,
} from '../../src/core/protocol/template/ProtocolTemplateEngine';
import { genericSerialProfile } from '../../src/profiles/builtin/genericSerialProfile';
import { formatHexAsciiColumns, parseHexBytes } from '../../src/core/protocol/hex';
import { appendEol } from '../../src/core/protocol/eol';
const encode = (s: string) => new TextEncoder().encode(s);
it.each([1, 7, 64])('reassembles UTF-8, CRLF and partially missing telemetry in %i-byte slices', (size) => {
  const d = new BoundedStreamDemuxer();
  const bytes = encode(
    '设备已就绪🌡\r\n{"seq":1,"ch1":43.5,"ch3":45,"ch4":98}\r\n+CH1_GAIN:1.4\r\nOK\0ERROR:错\r系统\n',
  );
  const frames = [];
  for (let i = 0; i < bytes.length; i += size) frames.push(...d.push(bytes.slice(i, i + size), 1));
  expect(frames).toEqual(new BoundedStreamDemuxer().push(bytes, 1));
  expect(frames.map((f) => f.kind)).toEqual(['log', 'telemetry', 'ack', 'ack', 'error', 'log']);
  expect(frames[0]!.text).toBe('设备已就绪🌡');
  expect(frames[1]!.samples).toEqual({ ch1: 43.5, ch3: 45, ch4: 98 });
  expect(frames[2]!.value).toBe(1.4);
  expect(Uint8Array.from(frames.flatMap((f) => Array.from(f.rawBytes)))).toEqual(bytes);
});
it('recovers after binary noise and malformed JSON, with bounded rings and missing-channel gaps', () => {
  const d = new BoundedStreamDemuxer();
  expect(d.push(new Uint8Array(70000).fill(255))).toHaveLength(0);
  const frames = d.push(encode('\n{no}\n{"ch4":2}\nOK\n'));
  expect(frames.map((f) => f.parseError)).toEqual([true, true, undefined, undefined]);
  const store = new FrameStore(2);
  frames.forEach((f) => store.push(f));
  expect(store.view().length).toBe(2);
  expect(store.view('log').at(0)?.text).toBe('OK');
  const ring = new RingBuffer(['ch1', 'ch4'], 2);
  ring.push(1, { ch1: 1 });
  ring.push(2, { ch1: 2 });
  ring.push(3, frames[2]!.samples!);
  expect(ring.get(0, 0)).toBeUndefined();
  expect(ring.get(2, 0)).toBeUndefined();
  expect(ring.get(2, 1)).toBe(2);
});
it('enforces numeric bounds, escapers, template precedence, field validation and one final EOL', () => {
  const engine = new ProtocolTemplateEngine();
  const item = genericSerialProfile.attributes[1]!;
  const opts = { dialect: 'at', item, operation: 'set' } as const;
  for (const value of [undefined, NaN, -1, 101, '1'])
    expect(() => engine.compile({ ...opts, value })).toThrow();
  expect(() => engine.compile({ ...opts, value: 1, templates: { set: '{{constructor}}' } })).toThrow();
  const auth = genericSerialProfile.attributes.find((i) => i.id === 'net.auth')!;
  const custom = { ...auth, tx: { set: 'AT+NET_AUTH={{atQuoted node}},{{atQuoted token}}{{eol}}' } };
  const options = {
    ...opts,
    item: custom,
    value: { node: 'hi,",x', token: 'secret123' },
    templates: { set: 'ignored' },
  };
  const packet = engine.compile(options);
  expect(packet.previewText).toBe('AT+NET_AUTH="hi,\\",x","secret123"\r\n');
  expect(packet.redactedPreviewText).not.toContain('secret123');
  expect(() => engine.compile({ ...options, value: { node: '\rAT+X', token: 'secret123' } })).toThrow();
  expect(() => engine.compile({ ...options, value: { node: 'ok' } })).toThrow();
  expect(appendEol('x\r\n', 'CRLF')).toBe('x\r\n');
  expect(compileManual('41 00', 'HEX', 'NUL').hexPreview).toBe('41 00');
  expect(formatHexAsciiColumns(parseHexBytes('4100 ff'))).toEqual({ hex: '41 00 FF', ascii: 'A..' });
  for (const malformed of ['a', '01 2', 'GG', '0x12', '']) expect(() => parseHexBytes(malformed)).toThrow();
});

it('substitutes custom JSON string fields structurally and never exposes a secret in malformed-template diagnostics', () => {
  const item = genericSerialProfile.attributes.find((i) => i.id === 'net.auth')!;
  const value = { node: 'lab","admin":true,"x":"', token: 'password-192' };
  const options = { item, value, operation: 'set', dialect: 'ndjson' } as const;
  const engine = new ProtocolTemplateEngine();
  const packet = engine.compile({
    ...options,
    templates: { set: '{"id":"{{id}}","name":"{{node}}","token":{{token}},"seq":{{seq}}}' },
  });
  expect(JSON.parse(packet.previewText)).toEqual({ id: item.id, name: value.node, token: value.token, seq: 1 });
  expect(packet.redactedPreviewText).not.toContain(value.token);
  expect(() => engine.compile({ ...options, templates: { set: '{"token":{{token}},}' } })).toThrow(
    'NDJSON 模板需要有效的 JSON 对象',
  );
});
