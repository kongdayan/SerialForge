import { scrubTerminalLine } from '../tailcat/TailcatRedactor';
import type { SampleSnapshot } from '../extractor/SampleSnapshot';
import { normalizeText } from '../extractor/TextNormalization';

export function scrubAgentText(text: string) {
  const clean = normalizeText(text, { stripAnsi: true });
  const scrubbed = scrubTerminalLine(clean);
  if (
    clean !== scrubbed ||
    /pass(?:word|wd|key)?|secret|token|api[-_ ]?key|authorization|bearer|psk|pin(?:\b|\d)|pswd|auth\b|OK\+Get:\s*\d{4,}|密码|密钥|验证码|sk-[\w-]+|(?:device[_-]?id|serial|imei|ssid|mac|addr)\b|(?:[\da-f]{2}:){5}|^(?:[\da-f]{2}\s*){4,}$|(?:[\da-f]{2}\s+){5}|wss?:\/\//i.test(
      scrubbed,
    )
  )
    return '[已脱敏]';
  return scrubbed.slice(0, 384);
}
export function agentPreview(snapshot: SampleSnapshot, hint: string) {
  if (snapshot.format === 'hex') throw Error('不外发原始 HEX');
  const unique = [
    ...new Set(
      snapshot.frames.filter((f) => f.direction === 'rx' && !f.bytes).map((f) => scrubAgentText(f.text)),
    ),
  ];
  const lines =
    unique.length <= 25
      ? unique
      : Array.from({ length: 25 }, (_, i) => unique[Math.floor((i * (unique.length - 1)) / 24)]!);
  return JSON.stringify({ hint: scrubAgentText(hint), lines }, null, 2);
}
