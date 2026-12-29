// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { TypedRxMatcher, synthesizeRxTemplate } from '../../src/core/protocol/matcher/TypedRxMatcher';
import { TextCodec, encodeText } from '../../src/core/protocol/encoding/textCodec';

describe('M2 Zero-Regex TypedRxMatcher & Symmetric GBK/ASCII/UTF-8 TextCodec', () => {
  it('matches all 10 bounded RX token types in linear time and rejects malformed values', () => {
    const matcher = new TypedRxMatcher(
      '+{{key}}:{{number:val}},{{int:offset}},{{uint:cnt}},{{hex:flag}},{{bool:ok}},{{quoted:ssid}},{{ipv4:ip}},{{mac:hw}},{{word:tag}}|{{rest:note}}',
      { key: 'STATUS' },
    );
    const hit = matcher.match(
      '+STATUS:-12.5e1,-40,99,0x1A,true,"Lab \\"A\\"",192.168.31.104,A0:B7:65:FE:12:04,ONLINE|all good!',
    );
    expect(hit).toEqual({
      val: -125,
      offset: -40,
      cnt: 99,
      flag: 26,
      ok: true,
      ssid: 'Lab "A"',
      ip: '192.168.31.104',
      hw: 'A0:B7:65:FE:12:04',
      tag: 'ONLINE',
      note: 'all good!',
    });

    // Reject invalid IPv4 octet > 255 and negative uint
    expect(
      matcher.match(
        '+STATUS:1,-1,99,0x1A,true,"Lab",999.168.1.1,A0:B7:65:FE:12:04,ONLINE|bad ip',
      ),
    ).toBeNull();
    expect(
      matcher.match(
        '+STATUS:1,-1,-5,0x1A,true,"Lab",192.168.1.1,A0:B7:65:FE:12:04,ONLINE|bad uint',
      ),
    ).toBeNull();

    // Reject adjacent unseparated variables
    expect(() => new TypedRxMatcher('{{number:a}}{{number:b}}')).toThrow(/相邻/);
  });

  it('synthesizes accurate TypedRxMatcher rules from highlighted terminal substrings', () => {
    expect(synthesizeRxTemplate('Connected to 192.168.31.104', { start: 13, end: 27 }, 'ip')).toBe(
      'Connected to {{ipv4:ip}}',
    );
    expect(synthesizeRxTemplate('device/A0:B7:65:FE:12:04', { start: 7, end: 24 }, 'mac')).toBe(
      'device/{{mac:mac}}',
    );
    expect(synthesizeRxTemplate('+WEIGHT_SCALE:1.0500', { start: 14, end: 20 })).toBe(
      '+WEIGHT_SCALE:{{number:value}}',
    );
  });

  it('encodes & streaming-decodes split 2-byte GBK Chinese text and rejects unencodable characters', () => {
    const sample = '称重标定W1=1.05克';
    const gbkBytes = encodeText(sample, 'gbk');
    // GBK takes 2 bytes per Chinese char (5 chars * 2 + 7 ASCII = 17 bytes, vs UTF-8 22 bytes)
    expect(gbkBytes.length).toBe(17);

    // Feed byte-by-byte into streaming GBK TextCodec to verify multi-byte boundary safety
    const codec = new TextCodec('gbk');
    let out = '';
    for (let i = 0; i < gbkBytes.length; i++) {
      out += codec.decode(gbkBytes.subarray(i, i + 1), i < gbkBytes.length - 1);
    }
    expect(out).toBe(sample);

    // Unencodable emoji in GBK and non-ASCII in strict ASCII must throw explicitly
    expect(() => encodeText('重量⚖️', 'gbk')).toThrow(/GBK 无法编码/);
    expect(() => encodeText('温度', 'ascii')).toThrow(/ASCII 无法编码/);
    expect(() => new TextCodec('ascii').decode(Uint8Array.of(0x80))).toThrow(/ASCII 仅支持 7 位/);
  });
});
