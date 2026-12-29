import type {
  Action,
  Attribute,
  OpenThingProfile,
  Operation,
  Value,
} from '../../profiles/schema/openThingSchema';
import { defaults, ProtocolTemplateEngine } from '../../core/protocol/template/ProtocolTemplateEngine';
import { encodeText } from '../../core/protocol/encoding/textCodec';
import { formatHexBytes } from '../../core/protocol/hex';
import { ruleNames } from '../../core/protocol/matcher/RxRules';

export type Item = Action | Attribute;
export const operations = (item: Item): Operation[] => ('access' in item ? item.access : ['exec']);
export function sampleValue(item: Item): Value {
  if (!('type' in item)) return '';
  if (item.type === 'number') return Math.max(item.min ?? -Infinity, Math.min(item.max ?? Infinity, 1));
  if (item.type === 'composite')
    return Object.fromEntries(
      (item.fields ?? []).map((f) => [
        f.key,
        f.type === 'number'
          ? (f.min ?? 1)
          : 'example0'.padEnd(Math.min(1024, f.minLength ?? 0), '0').slice(0, f.maxLength),
      ]),
    );
  return item.id.endsWith('.ip') ? '192.168.1.10' : item.id === 'wifi.mac' ? 'A0:B7:65:FE:12:04' : 'demo';
}
export function txSource(p: OpenThingProfile, item: Item, op: Operation) {
  return item.tx?.[op] ?? p.templates?.[p.dialect]?.[op] ?? defaults[p.dialect][op];
}
export function exampleRx(p: OpenThingProfile, item: Item, value = sampleValue(item)) {
  const reported =
    typeof value === 'object'
      ? Object.fromEntries(
          Object.entries(value).filter(
            ([k]) => !('fields' in item && item.fields?.some((f) => f.key === k && f.secret)),
          ),
        )
      : value;
  const rx = item.rx;
  if (p.dialect === 'ndjson' && !rx?.response && !rx?.success)
    return JSON.stringify({ seq: 1, id: item.id, ok: true, value: 'type' in item ? reported : undefined });
  const fill = (s: string) =>
    s.replace(/\{\{([^{}]+)\}\}/g, (_, token: string) => {
      if (token === 'key') return item.key;
      if (token === 'id') return item.id;
      if (token === 'legacyId') return item.legacyId;
      const [type, name] = token.split(':');
      const example: Record<string, string> = {
        ipv4: '192.168.1.10',
        mac: 'A0:B7:65:FE:12:04',
        bool: 'true',
        quoted: '"demo"',
        hex: '0x01',
        int: '1',
        uint: '1',
        number: '1',
      };
      return name === 'seq' ? '1' : (example[type!] ?? 'demo');
    });
  const lines: string[] = [];
  if (rx?.response) lines.push(fill(rx.response));
  else if ('type' in item)
    lines.push((p.dialect === 'at' ? '+' + item.key + ':' : item.id + '=') + JSON.stringify(reported));
  if (item.transaction.completion !== 'value-only') lines.push(fill(rx?.success ?? 'OK'));
  return lines.join('\r\n');
}
const engine = new ProtocolTemplateEngine();
export function commands(p: OpenThingProfile) {
  return [...p.attributes, ...p.actions].flatMap((item) =>
    operations(item).map((op) => {
      const source = txSource(p, item, op);
      const packet = engine.compile({
        ...p,
        item,
        operation: op,
        value: sampleValue(item),
        templates: p.templates?.[p.dialect],
        seq: 1,
        timestamp: 1000,
      });
      return { item, op, source, packet };
    }),
  );
}
export function protocolMarkdown(p: OpenThingProfile) {
  const lines = [
    '# ' + p.name,
    '',
    'OpenThing v2 · ' +
      p.dialect.toUpperCase() +
      ' · ' +
      p.encoding +
      ' · ' +
      (p.dialect === 'hex' ? '二进制帧，无行尾' : 'TX ' + p.eol),
    '',
    '以下示例使用 seq = 1 和合成测试参数。RX 行以 CRLF 结束。',
  ];
  for (const { item, op, source, packet } of commands(p)) {
    const rx = exampleRx(p, item) + '\r\n';
    lines.push(
      '',
      '## ' + op.toUpperCase() + ' ' + item.id + ' · ' + item.name,
      '',
      item.transaction.completion +
        ' · ' +
        item.transaction.timeoutMs +
        ' ms · retries ' +
        item.transaction.retry,
      '',
      '~~~text',
      'Template  ' + source,
      'TX  ' + JSON.stringify(packet.previewText),
      'TX bytes  ' + packet.hexPreview,
      'RX  ' + JSON.stringify(rx),
      'RX bytes  ' + formatHexBytes(encodeText(rx, p.encoding)),
      ...ruleNames.filter((k) => item.rx?.[k]).map((k) => k + '  ' + item.rx![k]),
      '~~~',
    );
  }
  return lines.join('\n');
}

// C octal escapes are length bounded even next to hex digits, quotes and NUL bytes.
const cBytes = (b: Uint8Array) =>
  '"' + Array.from(b, (n) => '\\' + n.toString(8).padStart(3, '0')).join('') + '"';
export function protocolHeader(p: OpenThingProfile) {
  const rows = commands(p).map(({ item, op, source, packet }) => {
    const dynamic = Array.from(source.matchAll(/\{\{([^{}]+)\}\}/g)).filter(
      (m) => !['key', 'id', 'legacyId', 'eol', 'reg'].includes(m[1]!.trim().split(/\s+/).at(-1)!),
    );
    const crc = source.trim().endsWith('{{crc16_modbus}}');
    let prefix = packet.bytes;
    if (dynamic.length) {
      const head = source.slice(0, dynamic[0]!.index);
      if (p.dialect === 'hex') {
        prefix = head.trim()
          ? engine.compile({
              operation: op,
              dialect: 'hex',
              value: sampleValue(item),
              item: { ...item, tx: { [op]: head } },
            }).bytes
          : new Uint8Array();
      } else {
        const text = head
          .replaceAll('{{key}}', item.key)
          .replaceAll('{{id}}', item.id)
          .replaceAll('{{legacyId}}', item.legacyId);
        prefix = encodeText(text, p.encoding);
      }
    }
    const literal = JSON.stringify(source).replaceAll('?', '\\?');
    return (
      '  {"' +
      item.id +
      '", "' +
      op +
      '", ' +
      literal +
      ', ' +
      cBytes(prefix) +
      ', ' +
      prefix.length +
      ', ' +
      (dynamic.length ? 0 : packet.byteLength) +
      ', ' +
      Number(crc) +
      '},'
    );
  });
  return `/* SerialForge ${p.dialect.toUpperCase()} / ${p.encoding} / ${p.dialect === 'hex' ? 'binary' : p.eol}
 * Feed one complete frame including terminator from uart_read_bytes or Serial.read.
 * This stub identifies candidates. Validate dynamic fields and lengths against
 * the template before dispatch. Supply a frame boundary for variable HEX data. */
#ifndef SERIALFORGE_PROTOCOL_H
#define SERIALFORGE_PROTOCOL_H
#include <stdint.h>
#include <stddef.h>
#include <string.h>
typedef struct {
  const char *id, *operation, *layout, *prefix;
  size_t prefix_len, exact_len;
  int modbus;
} sf_command;
static const sf_command sf_commands[] = {
${rows.join('\n')}
  {NULL, NULL, NULL, NULL, 0, 0, 0}
};
static inline uint16_t sf_crc16(const uint8_t *p, size_t n) {
  uint16_t crc = 0xffff;
  while (n--) {
    crc ^= *p++;
    for (unsigned i = 0; i < 8; ++i)
      crc = (uint16_t)((crc >> 1) ^ ((crc & 1) ? 0xa001 : 0));
  }
  return crc;
}
static inline const sf_command *sf_parse(const uint8_t *p, size_t n) {
  if (!p || !n || n > 65536u) return NULL;
  const sf_command *best = NULL;
  for (const sf_command *c = sf_commands; c->id; ++c) {
    if (n < c->prefix_len || (c->exact_len && n != c->exact_len)) continue;
    if (memcmp(p, c->prefix, c->prefix_len)) continue;
    if (c->modbus && (n < c->prefix_len + 2 ||
        sf_crc16(p, n - 2) != (uint16_t)(p[n-2] | ((uint16_t)p[n-1] << 8)))) continue;
    if (!best || c->prefix_len > best->prefix_len) best = c;
  }
  return best;
}
#endif
`;
}
