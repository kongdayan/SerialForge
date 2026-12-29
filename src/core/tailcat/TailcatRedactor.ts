// Redacts inline credentials in post-demux terminal records while keeping
// surrounding non-sensitive JSON/log structure intact whenever delimiters close cleanly.
const KEY_NAMES =
  'password|passwd|pswd|pwd|passkey|wifi_pass|wifi_pwd|secret_key|private_key|secret|' +
  'access_token|refresh_token|auth_token|api_token|id_token|token|api_key|apikey|psk|pin|authorization|auth';

const jsonQuoted = new RegExp(
  `((?:^|[^a-z0-9_])["'](?:${KEY_NAMES})["']\\s*:\\s*)(?:"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*')`,
  'gi',
);
const kvQuoted = new RegExp(
  `((?:^|[^a-z0-9_])(?:${KEY_NAMES})\\s*[:=]\\s*)(?:"(?:\\\\.|[^"\\\\])*"|'(?:\\\\.|[^'\\\\])*')`,
  'gi',
);
const kvUnterminatedQuote = new RegExp(
  `((?:^|[^a-z0-9_])["']?(?:${KEY_NAMES})["']?\\s*[:=]\\s*)(?!["']\\[已脱敏\\]["'])["'][\\s\\S]*`,
  'gi',
);
const kvRaw = new RegExp(
  `((?:^|[^a-z0-9_])["']?(?:${KEY_NAMES})["']?\\s*[:=]\\s*)(?!["']?\\[已脱敏\\]["']?|Bearer\\s+\\[已脱敏\\])([^\\s,;}\\]]+)`,
  'gi',
);
const bearer = /(\bBearer\s+)[A-Za-z0-9._~+/=-]+/gi;
const atPinOrPass =
  /((?:^|\s)(?:AT\+(?:PSWD|PIN|PASS)|\+(?:PSWD|PIN|PASS))\s*[:=]?\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;]+)/gi;
const atWifiJoin =
  /(\bAT\+CWJAP(?:_CUR|_DEF)?\s*=\s*"(?:\\.|[^"\\])*"\s*,\s*)(?:"(?:\\.|[^"\\])*"|[\s\S]*)/gi;

export function scrubTerminalLine(text: string): string {
  if (!text) return text;
  return text
    .replace(atWifiJoin, '$1"[已脱敏]"')
    .replace(atPinOrPass, (m, prefix: string) => {
      const rest = m.slice(prefix.length);
      if (rest === '?') return m;
      const quoted =
        (rest.startsWith('"') && rest.endsWith('"')) || (rest.startsWith("'") && rest.endsWith("'"));
      return prefix + (quoted ? '"[已脱敏]"' : '[已脱敏]');
    })
    .replace(bearer, '$1[已脱敏]')
    .replace(jsonQuoted, '$1"[已脱敏]"')
    .replace(kvQuoted, '$1"[已脱敏]"')
    .replace(kvUnterminatedQuote, '$1[已脱敏]')
    .replace(kvRaw, '$1[已脱敏]');
}
