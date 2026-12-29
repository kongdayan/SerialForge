const octets = Array.from({ length: 256 }, (_, i) => i.toString(16).toUpperCase().padStart(2, '0'));
export function parseHexBytes(text: string) {
  if (!text.trim()) throw Error('请输入 HEX 字节');
  const bytes: number[] = [];
  for (const word of text.trim().split(/\s+/)) {
    if (!/^(?:[\da-f]{2})+$/i.test(word)) throw Error('HEX 必须为成对的十六进制字符 (00–FF)');
    for (let i = 0; i < word.length; i += 2) bytes.push(parseInt(word.slice(i, i + 2), 16));
  }
  return Uint8Array.from(bytes);
}
export function formatHexBytes(bytes: Uint8Array) {
  return Array.from(bytes, (b) => octets[b]).join(' ');
}
export function formatHexAsciiColumns(bytes: Uint8Array) {
  return {
    hex: formatHexBytes(bytes),
    ascii: Array.from(bytes, (b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.')).join(''),
  };
}
