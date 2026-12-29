type Scalar = string | number | boolean;
export type Captures = Record<string, Scalar>;
const types = ['number', 'int', 'uint', 'hex', 'bool', 'word', 'quoted', 'ipv4', 'mac', 'rest'];
const digit = (s: string) => s >= '0' && s <= '9';
const digits = (s: string) => s.length > 0 && [...s].every(digit);
const hex = (s: string) => s.length > 0 && [...s].every((c) => '0123456789abcdefABCDEF'.includes(c));
const field = (s: string) =>
  s.length > 0 &&
  s.length <= 64 &&
  [...s].every((c) => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-'.includes(c));

function convert(type: string, s: string): Scalar | undefined {
  if (type === 'rest') return s;
  if (!s || s.length > 4096) return;
  switch (type) {
    case 'number': {
      if (![...s].every((c) => '0123456789+-.Ee'.includes(c))) return;
      const n = Number(s);
      return Number.isFinite(n) ? n : undefined;
    }
    case 'int':
    case 'uint': {
      const unsigned = type === 'int' && '+-'.includes(s[0]!) ? s.slice(1) : s;
      if (digits(unsigned) && Number.isSafeInteger(Number(s))) return Number(s);
      return;
    }
    case 'hex': {
      const raw = s.toLowerCase().startsWith('0x') ? s.slice(2) : s;
      if (hex(raw) && Number.isSafeInteger(parseInt(raw, 16))) return parseInt(raw, 16);
      return;
    }
    case 'bool':
      if (['true', '1', 'on'].includes(s.toLowerCase())) return true;
      if (['false', '0', 'off'].includes(s.toLowerCase())) return false;
      return;
    case 'word':
      return [...s].every((c) => c.trim()) ? s : undefined;
    case 'quoted':
      if (s.startsWith('"') && s.endsWith('"')) {
        try {
          return JSON.parse(s);
        } catch {
          return;
        }
      }
      return;
    case 'ipv4': {
      const parts = s.split('.');
      if (parts.length === 4 && parts.every((p) => p.length <= 3 && digits(p) && Number(p) <= 255)) return s;
      return;
    }
    case 'mac': {
      const parts = s.split(s.includes(':') ? ':' : '-');
      if (parts.length === 6 && parts.every((p) => p.length === 2 && hex(p))) return s;
    }
  }
}

type Slot = { name: string; type: string; after: string };
// Each slot consumes once, through its first literal separator. No regex, retries or recursion.
export class TypedRxMatcher {
  private prefix = '';
  private slots: Slot[] = [];
  constructor(source: string, bindings: Record<string, string> = {}) {
    if (!source || source.length > 4096) throw Error('RX 模板长度应为 1–4096');
    let i = 0;
    const literal = (s: string) => {
      const last = this.slots.at(-1);
      if (last) last.after += s;
      else this.prefix += s;
    };
    while (i < source.length) {
      if (source.startsWith('\\{', i) || source.startsWith('\\\\', i)) {
        literal(source[i + 1]!);
        i += 2;
        continue;
      }
      if (!source.startsWith('{{', i)) {
        literal(source[i++]!);
        continue;
      }
      const end = source.indexOf('}}', i + 2);
      if (end < 0) throw Error('RX 变量缺少 }}');
      const token = source.slice(i + 2, end).trim();
      i = end + 2;
      if (Object.hasOwn(bindings, token)) {
        literal(bindings[token]!);
        continue;
      }
      const [type, name, extra] = token.includes(':') ? token.split(':') : ['word', token];
      if (
        !type ||
        !types.includes(type) ||
        !name ||
        !field(name) ||
        extra !== undefined ||
        this.slots.length >= 32 ||
        this.slots.some((v) => v.name === name) ||
        (this.slots.length && !this.slots.at(-1)!.after)
      )
        throw Error('无效或相邻的 RX 变量 ' + token);
      this.slots.push({ type, name, after: '' });
    }
  }
  match(line: string): Captures | null {
    if (line.length > 65536 || !line.startsWith(this.prefix)) return null;
    let pos = this.prefix.length;
    const result: Captures = Object.create(null);
    for (const { type, name, after } of this.slots) {
      let end = line.length;
      if (type === 'quoted') {
        if (line[pos] !== '"') return null;
        end = pos + 1;
        while (end < line.length && line[end] !== '"') end += line[end] === '\\' ? 2 : 1;
        end++;
      } else if (after) end = line.indexOf(after, pos);
      if (end < pos || end > line.length || !line.startsWith(after, end)) return null;
      const v = convert(type, line.slice(pos, end));
      if (v === undefined) return null;
      result[name] = v;
      pos = end + after.length;
    }
    return pos === line.length ? result : null;
  }
}
export function synthesizeRxTemplate(
  sampleLine: string,
  { start, end }: { start: number; end: number },
  targetField = 'value',
) {
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end > sampleLine.length ||
    end <= start ||
    !field(targetField)
  )
    throw Error('请选择有效字段');
  const s = sampleLine.slice(start, end);
  const type = [
    'ipv4',
    'mac',
    'number',
    'quoted',
    'bool',
    ...(s.toLowerCase().startsWith('0x') ? ['hex'] : []),
    'word',
    'rest',
  ].find((t) => convert(t, s) !== undefined);
  const escape = (literal: string) => literal.replaceAll('\\', '\\\\').replaceAll('{', '\\{');
  return (
    escape(sampleLine.slice(0, start)) +
    '{{' +
    type +
    ':' +
    targetField +
    '}}' +
    escape(sampleLine.slice(end))
  );
}
