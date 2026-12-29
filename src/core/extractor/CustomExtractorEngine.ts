import { normalizeText, type TextPreprocess } from './TextNormalization';
import { parseHexBytes } from '../protocol/hex';
import { TypedRxMatcher } from '../protocol/matcher/TypedRxMatcher';
import { RingBuffer } from '../telemetry/RingBuffer';

const readers = {
  u8: (v: DataView) => v.getUint8(0),
  i8: (v: DataView) => v.getInt8(0),
  u16le: (v: DataView) => v.getUint16(0, true),
  u16be: (v: DataView) => v.getUint16(0),
  i16le: (v: DataView) => v.getInt16(0, true),
  i16be: (v: DataView) => v.getInt16(0),
  u32le: (v: DataView) => v.getUint32(0, true),
  i32le: (v: DataView) => v.getInt32(0, true),
  f32le: (v: DataView) => v.getFloat32(0, true),
  f32be: (v: DataView) => v.getFloat32(0),
};
export type BinaryType = keyof typeof readers;
export const binaryTypes = Object.keys(readers) as BinaryType[];
export type ExtractorRule = {
  preprocess?: TextPreprocess;
  numericOnly?: boolean;
  id: string;
  name: string;
  unit?: string;
  scale?: number;
  offset?: number;
  precision?: number;
  lowAlarm?: number;
  highAlarm?: number;
  plotInScope?: boolean;
} & (
  | { mode: 'prefix'; prefix: string; keyBoundary?: boolean }
  | { mode: 'json-path'; path: string }
  | { mode: 'csv-column'; colIndex: number; columns?: number; delimiter: ',' | ';' | 'whitespace' }
  | { mode: 'pattern'; pattern: string; regex?: boolean }
  | { mode: 'binary-offset'; header?: string; byteOffset: number; dataType: BinaryType }
);
export const defaultRules: ExtractorRule[] = [
  { id: 'ch1', name: '通道 1 电压', mode: 'json-path', path: 'ch1', unit: 'V' },
  { id: 'ch2', name: '通道 2 电流', mode: 'json-path', path: 'ch2', unit: 'mA' },
  { id: 'ch3', name: '通道 3 读数', mode: 'json-path', path: 'ch3', unit: '' },
  { id: 'ch4', name: '通道 4 读数', mode: 'json-path', path: 'ch4', unit: '' },
];
export function summary(r: ExtractorRule) {
  switch (r.mode) {
    case 'prefix':
      return '前缀 ' + r.prefix;
    case 'json-path':
      return 'JSON ' + r.path;
    case 'csv-column':
      return (r.delimiter === 'whitespace' ? '空格' : r.delimiter) + ' 第 ' + r.colIndex + ' 列';
    case 'pattern':
      return (r.regex ? '正则 ' : '模板 ') + r.pattern;
    case 'binary-offset':
      return (r.header || '任意帧') + ' +' + r.byteOffset + ' ' + r.dataType;
  }
}
function checkInt(n: number, lo: number, hi: number) {
  if (!Number.isInteger(n) || n < lo || n > hi) throw Error('请输入 ' + lo + '–' + hi + ' 的整数');
}
function required(s: string) {
  if (!s.trim() || s.length > 4096) throw Error('规则内容应为 1–4096 个字符');
  return s;
}
const decimal = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
function compileText(
  r: Exclude<ExtractorRule, { mode: 'binary-offset' }>,
): (line: string, json: unknown) => unknown {
  switch (r.mode) {
    case 'prefix': {
      const key = required(r.prefix);
      return (line) => {
        let at = line.indexOf(key);
        while (r.keyBoundary && at > 0 && !/[\s,;]/.test(line[at - 1]!))
          at = line.indexOf(key, at + key.length);
        if (at < 0) return;
        const rest = line.slice(at + key.length).trimStart();
        if (rest.startsWith('"')) return /^"([^"]*)"/.exec(rest)?.[1];
        const n = decimal.exec(rest)?.[0];
        if (n && rest[n.length] !== '.') return n;
        return /^[^\s,;}]+/.exec(rest)?.[0];
      };
    }
    case 'json-path': {
      const keys = required(r.path).split('.');
      if (keys.some((k) => !k)) throw Error('字段路径不能为空');
      return (_, obj) => {
        for (const k of keys) {
          if (!obj || typeof obj !== 'object' || !Object.hasOwn(obj, k)) return;
          obj = (obj as Record<string, unknown>)[k];
        }
        return obj;
      };
    }
    case 'csv-column':
      checkInt(r.colIndex, 1, 32);
      return (line) => {
        const cells = line
          .trim()
          .split(r.delimiter === 'whitespace' ? /\s+/ : r.delimiter, (r.columns ?? r.colIndex) + 1);
        if (
          r.columns &&
          (cells.length !== r.columns || cells.some((c) => decimal.exec(c.trim())?.[0] !== c.trim()))
        )
          return;
        return cells[r.colIndex - 1]?.trim();
      };
    case 'pattern': {
      const source = required(r.pattern);
      if (r.regex) {
        if (source.length > 256 || /\\[1-9]|\(\?(?!:)|\)[+*{]/.test(source))
          throw Error('正则限 256 字符，禁止反向引用、断言和重复分组');
        const regex = new RegExp(source);
        if (new RegExp('(?:' + source + ')|').exec('')!.length < 2) throw Error('请用括号捕获第 1 组');
        return (line) => (line.length <= 4096 ? regex.exec(line)?.[1] : undefined);
      }
      const matcher = new TypedRxMatcher(source);
      return (line) => {
        if (line.length > 4096) return;
        const values = matcher.match(line);
        return values && (values.value ?? Object.values(values)[0]);
      };
    }
  }
}
type Stats = {
  value?: number | string;
  min?: number;
  max?: number;
  avg?: number;
  count: number;
  numericCount: number;
  status: '等待' | '正常' | '超上限' | '超下限';
};
function empty(): Stats {
  return { count: 0, numericCount: 0, status: '等待' };
}

export class Measurement {
  stats = empty();
  private buffer?: RingBuffer;
  get trace() {
    if (this.rule.plotInScope) return (this.buffer ??= new RingBuffer([this.rule.id], this.capacity));
  }
  get traceBytes() {
    return this.buffer?.byteLength ?? 0;
  }
  release() {
    this.buffer = undefined;
    this.reset();
  }
  readonly readText?: ReturnType<typeof compileText>;
  private header = new Uint8Array();
  private tail = new Uint8Array();
  private width = 0;
  constructor(
    readonly rule: ExtractorRule,
    private readonly capacity: number,
  ) {
    required(rule.id);
    required(rule.name);
    checkInt(rule.precision ?? 2, 0, 6);
    for (const n of [rule.scale, rule.offset, rule.lowAlarm, rule.highAlarm])
      if (n !== undefined && !Number.isFinite(n)) throw Error('请输入有效数值');
    if ((rule.lowAlarm ?? -Infinity) > (rule.highAlarm ?? Infinity)) throw Error('报警下限不能大于上限');
    if (rule.mode === 'binary-offset') {
      checkInt(rule.byteOffset, 0, 1024);
      if (rule.header?.trim()) this.header = parseHexBytes(required(rule.header));
      if (this.header.length > 1024) throw Error('帧头不能超过 1024 字节');
      this.width = Math.max(
        this.header.length,
        rule.byteOffset + (rule.dataType.endsWith('8') ? 1 : rule.dataType.includes('16') ? 2 : 4),
      );
    } else {
      this.readText = compileText(rule);
      if (!this.readText) throw Error('未知测点类型');
    }
  }
  reset() {
    this.stats = empty();
    this.clearStream();
  }
  clearStream() {
    this.tail = new Uint8Array();
    this.buffer?.clear();
  }
  // A header gives a synchronization point even across USB transfers. Without
  // a header there is no length information, so each transfer is one frame.
  bytes(chunk: Uint8Array, time: number, frameId: number) {
    const r = this.rule;
    if (r.mode !== 'binary-offset' || !chunk.length) return;
    let data = chunk;
    if (this.tail.length) {
      data = new Uint8Array(this.tail.length + chunk.length);
      data.set(this.tail);
      data.set(chunk, this.tail.length);
      this.tail = new Uint8Array();
    }
    for (let i = 0; i < data.length;) {
      if (this.header.length) {
        i = data.indexOf(this.header[0]!, i);
        if (i < 0) break;
        if (!this.header.every((b, j) => i + j >= data.length || data[i + j] === b)) {
          i++;
          continue;
        }
      }
      if (i + this.width > data.length) {
        if (this.header.length) this.tail = data.slice(i);
        break;
      }
      const view = new DataView(data.buffer, data.byteOffset + i + r.byteOffset, this.width - r.byteOffset);
      this.accept(readers[r.dataType](view), time, frameId);
      if (!this.header.length) break;
      i += this.width;
    }
  }
  accept(raw: unknown, time: number, frameId: number) {
    if (typeof raw === 'boolean') raw = String(raw);
    if (typeof raw === 'string') {
      const text = raw.trim();
      if (!text) return;
      raw = decimal.exec(text)?.[0] === text ? Number(text) : text;
    }
    const s = this.stats,
      r = this.rule;
    if (typeof raw === 'number') {
      const value = raw * (r.scale ?? 1) + (r.offset ?? 0);
      if (!Number.isFinite(value)) return;
      s.min = Math.min(s.min ?? value, value);
      s.max = Math.max(s.max ?? value, value);
      s.avg = (s.avg ?? 0) + (value - (s.avg ?? 0)) / ++s.numericCount;
      s.status =
        value > (r.highAlarm ?? Infinity) ? '超上限' : value < (r.lowAlarm ?? -Infinity) ? '超下限' : '正常';
      s.value = value;
      if (this.trace) {
        const last = this.trace.length ? this.trace.time(this.trace.total - 1) : time;
        this.trace.push(Math.max(time, last), { [r.id]: value }, frameId);
      }
    } else if (typeof raw === 'string' && !r.numericOnly) {
      s.value = raw.slice(0, 4096);
      s.status = '正常';
    } else return;
    s.count++;
  }
}
export const EXTRACTOR_STORAGE_KEY = 'serialforge.extractorRules.v2';

// Direct edits and batch replacements share the same revision stream.
class MeasurementMap extends Map<string, Measurement> {
  constructor(private changed: () => void) {
    super();
  }
  override set(id: string, p: Measurement) {
    super.set(id, p);
    this.changed();
    return this;
  }
  override delete(id: string) {
    const removed = super.delete(id);
    if (removed) this.changed();
    return removed;
  }
  override clear() {
    super.clear();
    this.changed();
  }
  commit(next: Map<string, Measurement>) {
    super.clear();
    for (const [id, p] of next) super.set(id, p);
    this.changed();
  }
}

export class CustomExtractorEngine {
  revision = 0;
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private changed() {
    this.revision++;
    this.listeners.forEach((fn) => fn());
  }
  readonly points = new MeasurementMap(() => this.changed());
  delete(id: string) {
    this.points.delete(id);
  }
  constructor(
    rules: ExtractorRule[] = [],
    // Even with 32 plotted rules, live and frozen traces together use <3 MiB
    // of the session's 4 MiB transfer/decoder reserve.
    private readonly capacity = 2048,
  ) {
    for (const r of rules) this.set(r);
  }
  rules(): ExtractorRule[] {
    return Array.from(this.points.values(), (p) => ({ ...p.rule }));
  }
  replaceRules(rules: ExtractorRule[]) {
    this.applyBatch(rules, 'replace');
  }
  applyBatch(rules: ExtractorRule[], mode: 'append' | 'replace') {
    const next = mode === 'append' ? new Map(this.points) : new Map<string, Measurement>();
    if (next.size + rules.length > 32) throw Error('最多添加 32 个测点');
    for (const r of rules) {
      if (next.has(r.id)) throw Error('重复测点 ' + r.id);
      next.set(r.id, new Measurement({ ...r }, this.capacity));
    }
    this.points.commit(next);
  }
  set(rule: ExtractorRule) {
    if (!this.points.has(rule.id) && this.points.size >= 32) throw Error('最多添加 32 个测点');
    this.points.set(rule.id, new Measurement({ ...rule }, this.capacity));
  }
  get traceBytes() {
    let bytes = 0;
    for (const p of this.points.values()) bytes += p.traceBytes;
    return bytes;
  }
  reset() {
    for (const p of this.points.values()) p.reset();
  }
  processLine(line: string, time = 0, frameId = 0) {
    let json: unknown;
    if (/^\s*[\[{]/.test(line)) {
      try {
        json = JSON.parse(line);
      } catch {
        /* Non-JSON lines can still match text rules. */
      }
    }
    // Generated rules usually share normalization; decode each variant once per line.
    let normalized: { text: string; json?: unknown }[] | undefined;
    for (const p of this.points.values()) {
      if (!p.readText) continue;
      const opts = p.rule.preprocess;
      if (!opts) {
        p.accept(p.readText(line, json), time, frameId);
        continue;
      }
      const key = (opts.stripAnsi ? 1 : 0) | (opts.stripTimestamp ? 2 : 0) | (opts.stripLogLevel ? 4 : 0);
      normalized ??= [];
      let input = normalized[key];
      if (!input) {
        const text = normalizeText(line, opts);
        input = normalized[key] = { text };
        if (text === line) input.json = json;
        else if (/^\s*[\[{]/.test(text)) {
          try {
            input.json = JSON.parse(text);
          } catch {
            /* Other text rules may match. */
          }
        }
      }
      p.accept(p.readText(input.text, input.json), time, frameId);
    }
  }
  processBytes(bytes: Uint8Array, time = 0, frameId = 0) {
    for (const p of this.points.values()) p.bytes(bytes, time, frameId);
  }
}

export function loadExtractorRules(): ExtractorRule[] {
  try {
    const raw = globalThis.localStorage?.getItem(EXTRACTOR_STORAGE_KEY);
    if (!raw) return defaultRules.map((r) => ({ ...r }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length > 32) return defaultRules.map((r) => ({ ...r }));
    const validated = new CustomExtractorEngine(parsed as ExtractorRule[], 16);
    return validated.rules();
  } catch {
    return defaultRules.map((r) => ({ ...r }));
  }
}

export function saveExtractorRules(rules: ExtractorRule[]) {
  try {
    globalThis.localStorage.setItem(EXTRACTOR_STORAGE_KEY, JSON.stringify(rules));
    return true;
  } catch {
    return false;
  }
}
