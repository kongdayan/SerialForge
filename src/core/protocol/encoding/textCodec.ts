export type Encoding = 'utf-8' | 'ascii' | 'gbk';
const utf8 = new TextEncoder();
let inverse: Map<number, number> | undefined;
function gbkTable() {
  const map = new Map<number, number>();
  for (let i = 0; i < 128; i++) map.set(i, i);
  const decoder = new TextDecoder('gbk');
  const pair = new Uint8Array(2);
  for (let hi = 0x81; hi <= 0xfe; hi++) {
    pair[0] = hi;
    for (let lo = 0x40; lo <= 0xfe; lo++) {
      if (lo === 127) continue;
      pair[1] = lo;
      const ch = decoder.decode(pair);
      if (ch.length === 1 && ch !== '\ufffd' && !map.has(ch.charCodeAt(0)))
        map.set(ch.charCodeAt(0), hi * 256 + lo);
    }
  }
  return map;
}
export function encodeText(text: string, encoding: Encoding = 'utf-8') {
  if (encoding === 'utf-8') return utf8.encode(text);
  const table = encoding === 'gbk' ? (inverse ??= gbkTable()) : undefined;
  const result = new Uint8Array(text.length * 2);
  let pos = 0,
    index = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    const n = code < 128 ? code : table?.get(code);
    if (n === undefined)
      throw Error(encoding.toUpperCase() + ' 无法编码第 ' + (index + 1) + ' 个字符「' + ch + '」');
    if (n > 255) result[pos++] = n >> 8;
    result[pos++] = n;
    index++;
  }
  return result.slice(0, pos);
}
export class TextCodec {
  private decoder: TextDecoder;
  constructor(readonly encoding: Encoding = 'utf-8') {
    this.decoder = new TextDecoder(encoding === 'gbk' ? 'gb18030' : 'utf-8');
  }
  encode(text: string) {
    return encodeText(text, this.encoding);
  }
  decode(bytes: Uint8Array, stream = true) {
    if (this.encoding === 'ascii' && bytes.some((b) => b > 127)) throw Error('ASCII 仅支持 7 位字符');
    return this.decoder.decode(bytes, { stream });
  }
  reset() {
    this.decoder.decode();
  }
}
