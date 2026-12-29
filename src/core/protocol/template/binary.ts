import { crc16Modbus, crc16CcittFalse, crc8, xorChecksum, sum8 } from '../checksum/crc';
import { parseHexBytes } from '../hex';

const checks = new Map(
  Object.entries({ crc16_modbus: crc16Modbus, crc16_ccitt: crc16CcittFalse, crc8, xor: xorChecksum, sum8 }),
);
const encoder = new TextEncoder();
function pack(type: string, value: unknown) {
  if (type === 'utf8') return encoder.encode(String(value));
  if (!['u8', 'u16le', 'u16be', 'i16le', 'i16be', 'u32le', 'i32le', 'f32le', 'f32be'].includes(type))
    throw Error('未知 HEX 类型 ' + type);
  if (typeof value !== 'number' || !Number.isFinite(value)) throw Error(type + ' 需要有限数字');
  const n = type === 'u8' ? 1 : type.includes('16') ? 2 : 4;
  const le = type.endsWith('le');
  const bytes = new Uint8Array(n);
  const view = new DataView(bytes.buffer);
  if (type.startsWith('f')) {
    if (!Number.isFinite(Math.fround(value)) || (value !== 0 && Math.fround(value) === 0))
      throw Error('f32 越界');
    view.setFloat32(0, value, le);
  } else {
    const span = 2 ** (8 * n),
      min = type.startsWith('i') ? -span / 2 : 0;
    if (!Number.isInteger(value) || value < min || value >= min + span) throw Error(type + ' 整数越界');
    if (n === 1) bytes[0] = value;
    else if (n === 2 && min < 0) view.setInt16(0, value, le);
    else if (n === 2) view.setUint16(0, value, le);
    else if (min < 0) view.setInt32(0, value, le);
    else view.setUint32(0, value, le);
  }
  return bytes;
}
export function compileBinary(source: string, vars: Map<string, unknown>) {
  if (!source.trim() || source.length > 4096) throw Error('无效 HEX 模板长度');
  const bytes = new Uint8Array(65536);
  let offset = 0,
    pos = 0;
  function append(chunk: Uint8Array) {
    if (pos + chunk.length > bytes.length) throw Error('单次发送不能超过 64 KiB');
    bytes.set(chunk, pos);
    pos += chunk.length;
  }
  function literal(s: string) {
    if (s.trim()) append(parseHexBytes(s));
  }
  for (const token of source.matchAll(/\{\{([^{}]+)\}\}/g)) {
    literal(source.slice(offset, token.index));
    offset = token.index + token[0].length;
    const [type = '', name, extra] = token[1]!.trim().split(/\s+/);
    const checksum = checks.get(type);
    if (checksum) {
      if (name || source.slice(offset).trim() || !pos) throw Error('校验必须位于帧尾');
      append(checksum(bytes.subarray(0, pos)));
    } else {
      if (!name || extra || vars.get(name) === undefined) throw Error('无效 HEX 变量 ' + token[1]);
      append(pack(type, vars.get(name)));
    }
  }
  literal(source.slice(offset));
  if (!pos) throw Error('空 HEX 帧');
  return bytes.slice(0, pos);
}
