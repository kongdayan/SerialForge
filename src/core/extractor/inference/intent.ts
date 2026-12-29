import type { ExtractorRule } from '../CustomExtractorEngine';

function matches(r: ExtractorRule, key: string) {
  const name = r.name.toLowerCase();
  const aliases = [name, name.split('.').at(-1)!];
  if (/temp/.test(name) || /^(°C|℃|C)$/.test(r.unit ?? '')) aliases.push('温度');
  if (/volt/.test(name) || /^(m?V)$/.test(r.unit ?? '')) aliases.push('电压');
  if (/hum/.test(name) || name === 'rh') aliases.push('湿度');
  if (r.unit === 'rpm') aliases.push('转速');
  if (/^(m?A)$/.test(r.unit ?? '')) aliases.push('电流');
  return aliases.includes(key.toLowerCase().trim());
}
export function applyIntent(rules: ExtractorRule[], hint: string) {
  const unknown: string[] = [];
  let active = rules;
  for (const part of hint
    .split(/[，,。；;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const filter = /^(?:只提取|只保留|保留)\s*(.+?)(?=画波形|示波|超过|低于|上限|下限|$)/.exec(part);
    let rest = part;
    if (filter && !/位小数/.test(filter[1]!)) {
      const keys = filter[1]!.trim().split(/\s*(?:和|与|、)\s*|\s+/);
      active = rules.filter((r) => keys.some((k) => matches(r, k)));
      unknown.push(...keys.filter((k) => !active.some((r) => matches(r, k))));
      rest = part.slice(filter[0].length);
    }
    while (rest.trim()) {
      const action =
        /^(.*?)(?:(超过|低于|上限|下限)\s*(-?\d+(?:\.\d+)?)\s*(?:报警)?|(画波形|示波(?:器)?)|保留\s*([0-6零一二两三四五六])\s*位小数|(毫伏转(?:换为)?伏))/.exec(
          rest.trim(),
        );
      if (!action) {
        unknown.push(rest);
        break;
      }
      const [whole, key, alarm, value, plot, digits, convert] = action;
      const targets = active.filter(
        (r) => (!key?.trim() || matches(r, key)) && (!convert || r.unit === 'mV'),
      );
      if (!targets.length || (alarm && !key?.trim() && targets.length > 1)) unknown.push(whole);
      else
        for (const r of targets) {
          if (alarm) r[/低|下/.test(alarm) ? 'lowAlarm' : 'highAlarm'] = Number(value);
          if (plot) r.plotInScope = true;
          if (digits)
            r.precision = /\d/.test(digits) ? +digits : '零一二三四五六'.indexOf(digits.replace('两', '二'));
          if (convert) {
            r.scale = 0.001;
            r.unit = 'V';
          }
        }
      rest = rest.trim().slice(whole.length);
    }
  }
  return { active, unknown };
}
