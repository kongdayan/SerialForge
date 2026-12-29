export const EOL = { CRLF: '\r\n', LF: '\n', CR: '\r', NUL: '\0', NONE: '' } as const;
export type Eol = keyof typeof EOL;
export function appendEol(text: string, mode: Eol) {
  return mode === 'NONE' ? text : text.replace(/[\r\n\0]+$/, '') + EOL[mode];
}
export function appendEolBytes(bytes: Uint8Array, mode: Eol) {
  const suffix = new TextEncoder().encode(EOL[mode]);
  if (!suffix.length || suffix.every((b, i) => bytes[bytes.length - suffix.length + i] === b)) return bytes;
  const joined = new Uint8Array(bytes.length + suffix.length);
  joined.set(bytes);
  joined.set(suffix, bytes.length);
  return joined;
}
