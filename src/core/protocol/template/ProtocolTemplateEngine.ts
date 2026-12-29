import { crc16Modbus, crc16CcittFalse, crc8, xorChecksum, sum8 } from '../checksum/crc';
import { compileBinary } from './binary';
import { type Encoding, encodeText, TextCodec } from '../encoding/textCodec';
import type {
  Action,
  Attribute,
  Dialect,
  DialectConfig,
  Operation,
  Value,
} from '../../../profiles/schema/openThingSchema';
import { appendEol, appendEolBytes, EOL, type Eol } from '../eol';
import { formatHexBytes, parseHexBytes } from '../hex';

export const defaults: Record<Dialect, DialectConfig['templates']> = {
  at: { get: 'AT+{{key}}?', set: 'AT+{{key}}={{value}}', exec: 'AT+{{key}}' },
  kv: { get: '{{legacyId}}?', set: '{{legacyId}}={{value}}', exec: '{{legacyId}}' },
  cli: { get: 'get {{id}}', set: 'set {{id}} {{value}}', exec: 'exec {{id}}' },
  hex: {
    get: 'AA 55 01 {{u16be reg}} {{crc16_modbus}}',
    set: 'AA 55 02 {{u16be reg}} {{utf8 jsonValue}} {{crc16_modbus}}',
    exec: 'AA 55 03 {{u16be reg}} {{crc16_modbus}}',
  },
  ndjson: {
    get: '{"op":"get","id":"{{id}}","seq":{{seq}}}',
    set: '{"op":"set","id":"{{id}}","value":{{jsonValue}},"seq":{{seq}}}',
    exec: '{"op":"exec","id":"{{id}}","seq":{{seq}}}',
  },
};
export const MASK = '••••••••';
export interface CompiledTxPacket {
  readonly bytes: Uint8Array;
  readonly previewText: string;
  readonly redactedPreviewText: string;
  readonly hexPreview: string;
  readonly byteLength: number;
  readonly id?: string;
  readonly operation?: Operation;
  readonly seq?: number;
  readonly dialect?: Dialect;
  readonly eol?: Eol;
  readonly pendingValue?: Value;
}
export interface CompileOptions {
  item: Attribute | Action;
  operation: Operation;
  value?: Value;
  dialect: Dialect;
  templates?: Partial<DialectConfig['templates']>;
  encoding?: Encoding;
  eol?: Eol;
  seq?: number;
  timestamp?: number;
}

export function secretKeys(attributes: Attribute[]) {
  const keys = attributes.flatMap(
    (a) => a.fields?.filter((f) => f.secret).map((f) => f.key.toLowerCase()) ?? [],
  );
  // Standard fields are already handled by the structured redactor below.
  return new Set(keys.filter((k) => !/^(pwd|password|passwd|psk|secret|token|api[_-]?key)$/.test(k)));
}
export function redact(text: string, secrets?: ReadonlySet<string>) {
  if (secrets?.size) {
    // An arbitrary profile key can have an unknown value syntax. Suppress
    // the whole line without compiling a profile-supplied regular expression.
    for (const match of text.matchAll(/\b([a-z][\w.-]*)["']?\s*[:=]/gi))
      if (secrets.has(match[1]!.toLowerCase())) return '[redacted]';
  }
  // Manual commands and device echoes can carry positional credentials.
  if (/^(?:AT\+NET_AUTH=|\+NET_AUTH:|set\s+net\.auth\s+)\s*"/i.test(text)) return 'net.auth ' + MASK;
  return text.replace(
    /((?:["']?\b(?:pwd|password|passwd|psk|secret|token|api[_-]?key)["']?)\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|[^\r\n]*)/gi,
    (_, key: string) => key + '"' + MASK + '"' + (_.endsWith(')') ? ')' : ''),
  );
}

function packet(
  bytes: Uint8Array,
  previewText: string,
  redactedPreviewText: string,
  meta: Partial<CompiledTxPacket> = {},
): CompiledTxPacket {
  // A non-empty typed array cannot be frozen. Keep the original bytes private.
  return Object.freeze({
    ...meta,
    get bytes() {
      return bytes.slice();
    },
    previewText,
    redactedPreviewText,
    hexPreview: formatHexBytes(bytes),
    byteLength: bytes.length,
  });
}

export const checksums = { modbus: crc16Modbus, ccitt: crc16CcittFalse, crc8, xor: xorChecksum, sum8 };
export type ManualChecksum = 'none' | keyof typeof checksums;
export function compileManual(
  text: string,
  mode: 'ASCII' | 'HEX',
  eol: Eol,
  encoding: Encoding = 'utf-8',
  checksum: ManualChecksum = 'none',
) {
  if (!text.length) throw Error('请输入命令');
  if (text.length > 196608) throw Error('单次发送不能超过 64 KiB');
  let bytes: Uint8Array;
  if (checksum === 'none') {
    bytes =
      mode === 'HEX' ? appendEolBytes(parseHexBytes(text), eol) : encodeText(appendEol(text, eol), encoding);
  } else {
    const body =
      mode === 'HEX'
        ? parseHexBytes(text)
        : encodeText(eol === 'NONE' ? text : text.replace(/[\r\n\0]+$/, ''), encoding);
    const check = checksums[checksum](body);
    const suffix = encodeText(EOL[eol]);
    // A checksum ending in CR/LF is still data, never deduplicate it as a terminator.
    bytes = new Uint8Array(body.length + check.length + suffix.length);
    bytes.set(body);
    bytes.set(check, body.length);
    bytes.set(suffix, body.length + check.length);
  }
  if (bytes.length > 65536) throw Error('单次发送不能超过 64 KiB');
  const preview = new TextCodec(
    mode === 'HEX' || (checksum !== 'none' && encoding === 'ascii') ? 'utf-8' : encoding,
  ).decode(bytes, false);
  return packet(bytes, preview, redact(preview));
}

type Node = { literal: string } | { variable: string; escape?: string };
function parseTemplate(source: string): Node[] {
  if (!source.trim() || source.length > 4096) throw Error('模板长度应为 1–4096');
  const nodes: Node[] = [];
  let offset = 0;
  for (const match of source.matchAll(/\{\{\s*(?:(atQuoted|cliEscaped)\s+|(raw:))?(\w+)\s*\}\}/g)) {
    nodes.push(
      { literal: source.slice(offset, match.index) },
      { variable: match[3]!, escape: match[1] ?? match[2] },
    );
    offset = match.index + match[0].length;
  }
  nodes.push({ literal: source.slice(offset) });
  if (nodes.some((n) => 'literal' in n && n.literal.includes('{{'))) throw Error('无效模板变量');
  return nodes;
}
// Parse the JSON structure before substituting any untrusted field. A placeholder
// can be a complete JSON value or part of a quoted string, never JSON syntax.
function jsonTemplate(ast: Node[], vars: Map<string, unknown>) {
  let quoted = false;
  const values = new Map<string, unknown>();
  const skeleton = ast
    .map((node, index) => {
      if ('literal' in node) {
        if (node.literal.includes('__sf_slot_')) throw Error('模板包含保留标记');
        for (let i = 0; i < node.literal.length; i++) {
          if (node.literal[i] === '\\') i++;
          else if (node.literal[i] === '"') quoted = !quoted;
        }
        return node.literal;
      }
      if (node.variable === 'eol') return '';
      const value = vars.get(node.variable);
      if (value === undefined) throw Error('缺少变量 ' + node.variable);
      const slot = '__sf_slot_' + index + '__';
      values.set(slot, value);
      return quoted ? slot : JSON.stringify(slot);
    })
    .join('');
  try {
    const obj = JSON.parse(skeleton, (_, v: unknown) => {
      if (typeof v !== 'string') return v;
      if (values.has(v)) return values.get(v);
      return v.replace(/__sf_slot_\d+__/g, (token) => String(values.get(token)));
    });
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw Error();
    return JSON.stringify(obj);
  } catch {
    throw Error('NDJSON 模板需要有效的 JSON 对象');
  }
}
function validate(
  value: unknown,
  rule: { type: string; min?: number; max?: number; minLength?: number; maxLength?: number },
  label: string,
) {
  if (value == null || value === '') throw Error('缺少 ' + label);
  if (rule.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw Error(label + ' 需要有效数字');
    if (rule.min != null && value < rule.min) throw Error(label + ' 不能小于 ' + rule.min);
    if (rule.max != null && value > rule.max) throw Error(label + ' 不能大于 ' + rule.max);
  } else {
    if (typeof value !== 'string' || /[\r\n\0]/.test(value)) throw Error(label + ' 需要单行文本');
    if (rule.minLength != null && value.length < rule.minLength)
      throw Error(label + ' 最少 ' + rule.minLength + ' 位');
    if (rule.maxLength != null && value.length > rule.maxLength)
      throw Error(label + ' 最多 ' + rule.maxLength + ' 位');
  }
}

export class ProtocolTemplateEngine {
  compile({
    item,
    operation,
    value,
    dialect,
    templates,
    encoding = 'utf-8',
    eol = 'CRLF',
    seq = 1,
    timestamp = Date.now(),
  }: CompileOptions) {
    eol = item.operations?.[operation]?.eol ?? eol;
    const attribute = 'access' in item ? item : undefined;
    if (operation === 'exec' ? attribute : !attribute?.access.includes(operation))
      throw Error('物模型不支持该操作');
    const fields = attribute?.fields ?? [];
    if (operation === 'set' && attribute) {
      if (attribute.type === 'composite') {
        if (typeof value !== 'object' || !value) throw Error('缺少复合参数');
        for (const f of fields)
          if (f.required || Object.hasOwn(value, f.key)) validate(value[f.key], f, f.label);
        const input = value;
        value = Object.fromEntries(
          fields.filter((f) => Object.hasOwn(input, f.key)).map((f) => [f.key, input[f.key]!]),
        );
      } else validate(value, attribute, attribute.name);
    } else value = undefined;
    const source = item.tx?.[operation] ?? templates?.[operation] ?? defaults[dialect][operation];
    const masked =
      typeof value === 'object'
        ? Object.freeze(
            Object.fromEntries(
              Object.entries(value).map(([k, v]) => [
                k,
                fields.some((f) => f.key === k && f.secret) ? MASK : v,
              ]),
            ),
          )
        : value;
    const variables = (v?: Value) => {
      const vars = new Map<string, unknown>(Object.entries(typeof v === 'object' ? v : {}));
      const base = {
        id: item.id,
        key: item.key,
        legacyId: item.legacyId,
        value: v,
        reg: item.reg,
        jsonValue: dialect === 'hex' ? JSON.stringify(v) : v,
        seq,
        timestamp,
        eol: '',
      };
      for (const [k, x] of Object.entries(base)) vars.set(k, x);
      return vars;
    };
    if (dialect === 'hex') {
      const bytes = compileBinary(source, variables(value));
      const preview = formatHexBytes(bytes);
      const sensitive =
        typeof value === 'object' && fields.some((f) => f.secret && Object.hasOwn(value!, f.key));
      return packet(bytes, preview, sensitive ? MASK : preview, {
        id: item.id,
        operation,
        dialect,
        pendingValue: masked,
      });
    }
    const ast = parseTemplate(source);
    if (
      ast.some(
        (n) =>
          'variable' in n &&
          n.escape === 'raw:' &&
          (n.variable !== 'value' ||
            dialect === 'ndjson' ||
            typeof value === 'object' ||
            /[\x00-\x1f\x7f\u2028\u2029]/.test(String(value))),
      )
    )
      throw Error('raw:value 仅允许单行标量');
    const render = (v?: Value) => {
      const vars = variables(v);
      if (dialect === 'ndjson') return appendEol(jsonTemplate(ast, vars), eol);
      const result = ast
        .map((n) => {
          if ('literal' in n) return n.literal;
          const x = vars.get(n.variable);
          if (x === undefined) throw Error('缺少变量 ' + n.variable);
          if (n.escape === 'raw:') return String(x);
          if (n.escape) return JSON.stringify(String(x));
          if (n.variable === 'jsonValue') return JSON.stringify(x);
          if (typeof x === 'object' && x !== null) {
            if (dialect === 'at' || dialect === 'cli')
              return Object.values(x)
                .map((s) => JSON.stringify(s))
                .join(dialect === 'at' ? ',' : ' ');
            return JSON.stringify(x);
          }
          if (n.variable === 'value' && typeof x === 'string' && (dialect === 'cli' || dialect === 'at'))
            return JSON.stringify(x);
          return String(x);
        })
        .join('')
        .replace(/[\r\n\0]+$/, '');
      if (!result.trim() || /[\r\n\0]/.test(result)) throw Error('模板必须生成单帧指令');

      return appendEol(result, eol);
    };
    const preview = render(value);
    const bytes = encodeText(preview, encoding);
    if (bytes.length > 65536) throw Error('单次发送不能超过 64 KiB');
    const requestSeq = dialect === 'ndjson' ? JSON.parse(preview.replace(/[\r\n\0]+$/, '')).seq : undefined;
    if (requestSeq !== undefined && !Number.isSafeInteger(requestSeq)) throw Error('seq 必须是安全整数');
    return packet(bytes, preview, render(masked), {
      id: item.id,
      operation,
      dialect,
      eol,
      seq: requestSeq,
      pendingValue: masked,
    });
  }
}
