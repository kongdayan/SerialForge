// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { crc16CcittFalse, crc16Modbus, crc8, sum8, xorChecksum } from '../../src/core/protocol/checksum/crc';
import { compileBinary } from '../../src/core/protocol/template/binary';
import { formatHexBytes } from '../../src/core/protocol/hex';

const ascii = (s: string) => new TextEncoder().encode(s);

describe('M2 Checksum Algorithms & Binary Frame Packing DSL', () => {
  it('matches standard CRC-16/MODBUS, CRC-16/CCITT-FALSE, CRC-8, XOR, and SUM8 reference vectors', () => {
    // Standard "123456789" check values:
    // CRC-16/MODBUS = 0x4B37 (little-endian wire bytes: 37 4B)
    // CRC-16/CCITT-FALSE = 0x29B1 (big-endian wire bytes: 29 B1)
    // CRC-8/SMBUS = 0xF4
    const digits = ascii('123456789');
    expect(formatHexBytes(crc16Modbus(digits))).toBe('37 4B');
    expect(formatHexBytes(crc16CcittFalse(digits))).toBe('29 B1');
    expect(formatHexBytes(crc8(digits))).toBe('F4');

    // Architectural spec Modbus frame vector: AA 55 01 00 01 -> BD D4
    const header = Uint8Array.of(0xaa, 0x55, 0x01, 0x00, 0x01);
    expect(formatHexBytes(crc16Modbus(header))).toBe('BD D4');
    expect(formatHexBytes(xorChecksum(Uint8Array.of(0x12, 0x34, 0x56)))).toBe('70');
    expect(formatHexBytes(sum8(Uint8Array.of(0xff, 0x02)))).toBe('01');
  });

  it('packs integer, float, and utf8 fields with strict endianness and rejects out-of-range values', () => {
    const vars = new Map<string, unknown>([
      ['op', 2],
      ['reg', 0x1234],
      ['delta', -2],
      ['val', 1.5],
      ['tag', 'OK'],
    ]);
    const frame = compileBinary(
      'AA 55 {{u8 op}} {{u16be reg}} {{i16le delta}} {{f32le val}} {{utf8 tag}} {{crc16_modbus}}',
      vars,
    );
    // AA 55 | 02 | 12 34 | FE FF (-2 i16le) | 00 00 C0 3F (1.5 f32le) | 4F 4B ("OK") | CRC16LE
    expect(formatHexBytes(frame.subarray(0, 13))).toBe('AA 55 02 12 34 FE FF 00 00 C0 3F 4F 4B');
    expect(frame.subarray(13)).toEqual(crc16Modbus(frame.subarray(0, 13)));

    // Out-of-bounds & non-tail checksum guards
    expect(() => compileBinary('AA {{u8 bad}}', new Map([['bad', 256]]))).toThrow(/越界/);
    expect(() => compileBinary('AA {{u8 bad}}', new Map([['bad', -1]]))).toThrow(/越界/);
    expect(() => compileBinary('AA {{i16be bad}}', new Map([['bad', 32768]]))).toThrow(/越界/);
    expect(() => compileBinary('AA {{u16le bad}}', new Map([['bad', 1.2]]))).toThrow(/越界/);
    expect(() => compileBinary('AA {{crc8}} 55', new Map())).toThrow(/帧尾/);
  });
});
