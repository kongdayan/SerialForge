import type { Action, Attribute, OpenThingProfile, Operation, Value } from './schema/openThingSchema';
import { ProtocolTemplateEngine } from '../core/protocol/template/ProtocolTemplateEngine';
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
  return item.id.endsWith('.ip') ? '192.168.1.10' : 'demo';
}

export function validateItems(profile: OpenThingProfile) {
  const engine = new ProtocolTemplateEngine(),
    keys = new Map<string, string>(),
    reports = new Set<string>();
  for (const item of [...profile.attributes, ...profile.actions]) {
    for (const key of [item.key, item.legacyId]) {
      if (keys.has(key) && keys.get(key) !== item.id) throw Error('重复键名 ' + key);
      keys.set(key, item.id);
    }
    if (item.rx?.unsolicited && item.rx.unsolicited === item.rx.response) throw Error('上报与响应模板重复');
    for (const pattern of [item.rx?.unsolicited, item.rx?.response]) {
      if (!pattern) continue;
      const resolved = pattern
        .replaceAll('{{key}}', item.key)
        .replaceAll('{{id}}', item.id)
        .replaceAll('{{legacyId}}', item.legacyId);
      const local = item.rx?.pendingOnly && pattern === item.rx.response;
      if (reports.has(resolved) && !local) throw Error('重复 RX 模板 ' + pattern);
      if (!local) reports.add(resolved);
    }
    for (const op of operations(item)) {
      const template = item.tx?.[op] ?? profile.templates?.[profile.dialect]?.[op] ?? '';
      if (
        /(?:AT\+(?:PIN|PSWD|PASS)\s*=?\s*["']?\d|(?:password|passwd|secret|token|api[_-]?key)["']?\s*[:=]\s*["']?[\w-])/i.test(
          template,
        )
      )
        throw Error('请移除模板中的固定凭据');
      engine.compile({
        ...profile,
        item,
        operation: op,
        value: sampleValue(item),
        templates: profile.templates?.[profile.dialect],
      });
    }
  }
  for (const c of profile.channels)
    if (c.attributeId && !profile.attributes.some((a) => a.id === c.attributeId))
      throw Error('无效通道引用 ' + c.attributeId);
}
