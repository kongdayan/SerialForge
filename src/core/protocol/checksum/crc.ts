// Each algorithm returns wire bytes, including the specified CRC byte order.
function table(poly: number, bits: number, reflected = false) {
  const top = 1 << (bits - 1);
  return Uint16Array.from({ length: 256 }, (_, i) => {
    let v = reflected ? i : i << (bits - 8);
    for (let k = 0; k < 8; k++)
      v = reflected ? (v >>> 1) ^ (v & 1 ? poly : 0) : (v << 1) ^ (v & top ? poly : 0);
    return v & (2 * top - 1);
  });
}
const modbus = table(0xa001, 16, true),
  ccitt = table(0x1021, 16),
  atm = table(7, 8);
export function crc16Modbus(data: Uint8Array) {
  let c = 0xffff;
  for (const b of data) c = (c >>> 8) ^ modbus[(c ^ b) & 255]!;
  return Uint8Array.of(c, c >>> 8);
}
export function crc16CcittFalse(data: Uint8Array) {
  let c = 0xffff;
  for (const b of data) c = ((c << 8) ^ ccitt[(c >>> 8) ^ b]!) & 65535;
  return Uint8Array.of(c >>> 8, c);
}
export const crc8 = (data: Uint8Array) => Uint8Array.of(data.reduce((c, b) => atm[c ^ b]!, 0));
export const xorChecksum = (data: Uint8Array) => Uint8Array.of(data.reduce((c, b) => c ^ b, 0));
export const sum8 = (data: Uint8Array) => Uint8Array.of(data.reduce((c, b) => c + b, 0));
