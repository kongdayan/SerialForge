import type { ExtractorRule } from '../CustomExtractorEngine';
import { normalizeText, standardText } from '../TextNormalization';
import type { Expected } from '../RuleVerifier';
import type { SampleFrame } from '../SampleSnapshot';
import { formatHexBytes } from '../../protocol/hex';

export interface Observation {
  rule: ExtractorRule;
  expected: Expected;
  warning?: string;
}
const decimal = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const numeric = new RegExp('^' + decimal.source + '$');
const physical = /^(°C|℃|°F|%|mV|V|mA|A|[kMG]?Hz|rpm|ms|µs|s|dBm|kPa|Pa|lux|C|mm|cm|m|W|kW)(?![a-zA-Z])/;
const sensitive = /password|passwd|secret|token|api[_-]?key|^pin$|^pass$|^psk$/i;
export const counter = /(?:^|\.)(?:ts(?:_us|_ms)?|seq|timestamp|counter|tick)$/i;
function scalar(v: unknown) {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'string' && v.trim()) return numeric.test(v.trim()) ? Number(v) : v.trim();
}
type Spec = ExtractorRule extends infer R
  ? R extends ExtractorRule
    ? Omit<R, 'name' | 'id'>
    : never
  : never;
export function observe(frames: SampleFrame[]) {
  const fields = new Map<string, Observation>(),
    sizes = new Map<string, number>(),
    unstable = new Set<string>();
  const lines = frames.map((f) => (f.direction === 'rx' ? normalizeText(f.text) : ''));
  for (const [i, line] of lines.entries()) {
    if (!line || line.length > 65536) continue;
    function add(name: string, spec: Spec, value: unknown, unit = '', warning?: string) {
      const v = scalar(value);
      if (v === undefined || name.length > 90 || sensitive.test(name)) return;
      const id =
        spec.mode +
        ':' +
        (spec.mode === 'pattern'
          ? spec.pattern
          : spec.mode === 'csv-column'
            ? spec.delimiter + spec.columns + ':' + name
            : name);
      let entry = fields.get(id);
      if (!entry) {
        if (fields.size >= 64) return;
        entry = {
          rule: { ...spec, id: 'log' + fields.size, name, unit, preprocess: standardText },
          expected: new Map(),
          warning,
        };
        fields.set(id, entry);
      }
      if (entry.expected.has(i) || (entry.rule.unit !== unit && typeof v === 'number')) unstable.add(id);
      entry.expected.set(i, v);
    }
    if (/^\s*[\[{]/.test(line)) {
      function walk(v: unknown, path: string, depth: number) {
        if (depth > 4) return;
        if (Array.isArray(v)) {
          if (sizes.has(path) && sizes.get(path) !== v.length) unstable.add('array:' + path);
          sizes.set(path, v.length);
          if (v.length > 8) return;
        }
        if (v && typeof v === 'object') {
          for (const [key, child] of Object.entries(v).slice(0, 80)) {
            if (!key || key.includes('.') || sensitive.test(key)) continue;
            walk(child, path ? path + '.' + key : key, depth + 1);
          }
        } else if (path) add(path, { mode: 'json-path', path }, v);
      }
      try {
        walk(JSON.parse(line), '', 0);
        continue;
      } catch {
        /* ordinary text */
      }
    }
    if (
      line.length > 4096 ||
      /OK\+Get:\s*\d{4,}|(?:^|\W)(?:pin|pass|pswd|pwd|secret|token|authorization|bearer|api[-_]?key)(?:\W|\d)/i.test(
        line,
      )
    )
      continue;
    let kv = false;
    for (const m of line.matchAll(/(?:^|[\s,;])([A-Za-z_][\w.-]{0,63})\s*([=:])\s*("[^"]*"|[^\s,;]+)/g)) {
      kv = true;
      const [, key, separator, raw] = m;
      const number = decimal.exec(raw!)?.[0];
      const tail = line.slice(m.index + m[0].length - raw!.length + (number?.length ?? 0)).trimStart();
      const unit = number ? (physical.exec(tail)?.[1] ?? '') : '';
      const isNumber = number && (number.length === raw!.length || !!unit);
      const prefix = key! + separator;
      const value = isNumber ? number : raw!.replace(/^"|"$/g, '');
      add(key!, { mode: 'prefix', prefix }, value, unit);
    }
    if (kv) continue;
    const tagged = /^(\$?[a-zA-Z][\w.-]*)([,;])(.+?)(\*[a-fA-F0-9]+)?$/.exec(line);
    const body = tagged?.[3] ?? line.trim();
    const delimiter =
      tagged?.[2] === ',' || body.includes(',')
        ? ','
        : tagged?.[2] === ';' || body.includes(';')
          ? ';'
          : 'whitespace';
    const parts = body.split(delimiter === 'whitespace' ? /\s+/ : delimiter);
    if (parts.length >= 2 && parts.length <= 32 && parts.every((s) => numeric.test(s.trim()))) {
      parts.forEach((part, j) => {
        if (!tagged)
          add(
            '第 ' + (j + 1) + ' 列',
            { mode: 'csv-column', delimiter, colIndex: j + 1, columns: parts.length },
            part,
          );
        else {
          const pattern =
            tagged[1]! +
            delimiter +
            parts
              .map((p, k) => p.replace(decimal, '{{number:' + (k === j ? 'value' : 'v' + k) + '}}'))
              .join(delimiter) +
            (tagged[4] ? '*{{hex:crc}}' : '');
          add(tagged[1] + ' ' + (j + 1), { mode: 'pattern', pattern }, part);
        }
      });
      continue;
    }
    if (!/[a-zA-Z\u4e00-\u9fff]/.test(line) || line.includes('{{')) continue;
    const excludedSpans: Array<[number, number]> = [];
    for (const pat of [
      /(?:[\da-fA-F]{2}[:-]){5}[\da-fA-F]{2}/g,
      /(?:\d{1,3}\.){2,3}\d{1,3}/g,
      /0x[\da-fA-F]+/g,
    ]) {
      for (const em of line.matchAll(pat)) {
        excludedSpans.push([em.index, em.index + em[0].length]);
      }
    }
    const allNums = Array.from(line.matchAll(new RegExp(decimal, 'g')));
    const nums = allNums.filter((n) => {
      const start = n.index,
        end = start + n[0].length;
      if (excludedSpans.some(([s, e]) => start < e && end > s)) return false;
      const prev = start > 0 ? line[start - 1]! : '';
      const next = end < line.length ? line[end]! : '';
      if (/[A-Za-z0-9_.]/.test(prev)) return false;
      if (next === '.' && /\d/.test(line[end + 1] ?? '')) return false;
      return true;
    });
    if (!nums.length || nums.length > 12) continue;
    nums.forEach((n, j) => {
      let pattern = '';
      let cursor = 0;
      nums.forEach((item, slot) => {
        pattern += line
          .slice(cursor, item.index)
          .replaceAll('\\', '\\\\')
          .replaceAll('{', '\\{');
        pattern += '{{number:' + (slot === j ? 'value' : 'v' + slot) + '}}';
        cursor = item.index + item[0].length;
      });
      pattern += line.slice(cursor).replaceAll('\\', '\\\\').replaceAll('{', '\\{');
      const label = line.slice(0, n.index).trim().split(/[,;:]/).at(-1)?.trim().slice(-42) || '读数';
      add(
        label + (nums.length > 1 ? ' ' + (j + 1) : ''),
        { mode: 'pattern', pattern },
        n[0],
        physical.exec(line.slice(n.index + n[0].length).trimStart())?.[1],
      );
    });
  }
  const out: Observation[] = [];
  for (const [id, field] of fields) {
    const { rule, expected } = field;
    if (unstable.has(id)) continue;
    if (
      rule.mode === 'json-path' &&
      [...sizes.keys()].some((p) => unstable.has('array:' + p) && (!p || rule.path.startsWith(p + '.')))
    )
      continue;
    const numbers = [...expected.values()].filter((v) => typeof v === 'number').length;
    if (numbers && numbers !== expected.size) {
      field.warning = '已排除非数值帧';
      for (const [i, v] of expected) if (typeof v !== 'number') expected.delete(i);
    }
    rule.numericOnly = numbers === expected.size;
    if (rule.mode === 'prefix') {
      const key = rule.name,
        sep = rule.prefix.at(-1)!;
      const collision = lines.some((line, i) => {
        const at = line.indexOf(rule.prefix);
        return (at >= 0 && at > 0 && !/[\s,;]/.test(line[at - 1]!)) || (at < 0 && expected.has(i));
      });
      if (!collision) rule.keyBoundary = true;
      if (collision) {
        const { prefix, ...base } = rule;
        const capture = rule.numericOnly ? decimal.source : '[^\\s,;]+';
        field.rule = {
          ...base,
          mode: 'pattern',
          pattern: '(?:^|[\\s,;])' + key.replaceAll('.', '\\.') + '\\s*' + sep + '\\s*(' + capture + ')',
          regex: true,
        };
      }
    }
    out.push(field);
  }
  return out.sort((a, b) => Number(counter.test(a.rule.name)) - Number(counter.test(b.rule.name)));
}

export function binaryFields(frames: SampleFrame[]): Observation[] {
  const first = frames[0]?.bytes;
  if (
    !first ||
    first.length < 3 ||
    frames.length < 2 ||
    !frames.every(
      (f) => f.bytes?.length === first.length && f.bytes[0] === first[0] && f.bytes[1] === first[1],
    )
  )
    return [];
  const header = formatHexBytes(first.slice(0, 2)),
    out: Observation[] = [];
  for (let i = 2; i < Math.min(first.length, 18); i += 2) {
    for (const dataType of i + 1 < first.length ? (['u16le', 'u16be'] as const) : (['u8'] as const)) {
      const expected: Expected = new Map();
      frames.forEach(({ bytes }, j) => {
        const lo = bytes![i]!,
          hi = bytes![i + 1] ?? 0;
        expected.set(j, dataType === 'u16be' ? lo * 256 + hi : lo + hi * 256);
      });
      out.push({
        rule: {
          mode: 'binary-offset',
          id: 'bin' + out.length,
          name: '偏移 ' + i + ' ' + dataType,
          header,
          dataType,
          byteOffset: i,
        },
        expected,
        warning: '仅基于样本推测 · ' + first.length + ' B，请确认帧界、类型和字节序',
      });
    }
  }
  return out;
}
