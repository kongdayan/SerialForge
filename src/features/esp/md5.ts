// esptool-js passes a byte string (not UTF-8) to calculateMD5Hash.
// This digest is the ESP ROM's write verification checksum.
const shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const constants = Int32Array.from({ length: 64 }, (_, i) => Math.floor(2 ** 32 * Math.abs(Math.sin(i + 1))));
export function firmwareMd5(data: string | Uint8Array) {
  const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64);
  if (typeof data === 'string') for (let i = 0; i < data.length; i++) padded[i] = data.charCodeAt(i);
  else padded.set(data);
  padded[data.length] = 128;
  const view = new DataView(padded.buffer);
  view.setBigUint64(padded.length - 8, BigInt(data.length) * 8n, true);
  let a = 0x67452301,
    b = 0xefcdab89,
    c = 0x98badcfe,
    d = 0x10325476;
  for (let block = 0; block < padded.length; block += 64) {
    const aa = a,
      bb = b,
      cc = c,
      dd = d;
    for (let i = 0; i < 64; i++) {
      const group = i >>> 4;
      const f =
        group === 0
          ? (b & c) | (~b & d)
          : group === 1
            ? (d & b) | (~d & c)
            : group === 2
              ? b ^ c ^ d
              : c ^ (b | ~d);
      const index = (group === 0 ? i : group === 1 ? 5 * i + 1 : group === 2 ? 3 * i + 5 : 7 * i) & 15;
      const v = (a + f + constants[i]! + view.getInt32(block + 4 * index, true)) | 0;
      const shift = shifts[group * 4 + (i & 3)]!;
      a = d;
      d = c;
      c = b;
      b = (b + ((v << shift) | (v >>> (32 - shift)))) | 0;
    }
    a = (aa + a) | 0;
    b = (bb + b) | 0;
    c = (cc + c) | 0;
    d = (dd + d) | 0;
  }
  [a, b, c, d].forEach((v, i) => view.setInt32(4 * i, v, true));
  return Array.from(padded.subarray(0, 16), (v) => v.toString(16).padStart(2, '0')).join('');
}
