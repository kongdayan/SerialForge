import type { Action, Attribute, Value, Operation } from '../../../profiles/schema/openThingSchema';
import type { Frame } from '../demux/BoundedStreamDemuxer';
import { TypedRxMatcher, type Captures } from './TypedRxMatcher';

export const ruleNames = ['error', 'success', 'unsolicited', 'response'] as const;
type RuleName = (typeof ruleNames)[number];
type Rule = {
  getValueOnly?: boolean;
  setAckOnly?: boolean;
  id: string;
  name: RuleName;
  matcher: TypedRxMatcher;
  secrets: string[];
};
function valueOf(fields: Captures): Value | undefined {
  const values = Object.entries(fields)
    .filter(([k]) => k !== 'seq')
    .map(([k, v]) => [k, typeof v === 'boolean' ? Number(v) : v] as const);
  if (!values.length) return;
  return (
    values.find(([name]) => name === 'value')?.[1] ??
    (values.length === 1 ? values[0]![1] : Object.fromEntries(values))
  );
}
export class RxRules {
  private byId = new Map<string, Rule[]>();
  private reports: Rule[] = [];
  constructor(items: (Action | Attribute)[]) {
    for (const item of items) {
      const { id, key, legacyId, rx } = item;
      if (!rx) continue;
      const rules: Rule[] = [];
      const secrets =
        ('fields' in item ? item.fields : undefined)?.filter((f) => f.secret).map((f) => f.key) ?? [];
      for (const name of ruleNames) {
        const source = rx[name];
        if (!source) continue;
        const rule = {
          id,
          name,
          getValueOnly: rx.pendingOnly && item.operations?.get?.completion === 'value-only',
          setAckOnly: rx.pendingOnly && item.operations?.set?.completion === 'ack-only',
          matcher: new TypedRxMatcher(source, { id, key, legacyId }),
          secrets,
        };
        rules.push(rule);
        if ((name === 'response' && !rx.pendingOnly) || name === 'unsolicited') this.reports.push(rule);
      }
      if (rules.length) this.byId.set(id, rules);
    }
  }
  apply(frame: Frame, pending?: string, operation?: Operation) {
    const local = pending ? this.byId.get(pending) : undefined;
    const tryRule = ({ id, name, matcher, secrets, getValueOnly, setAckOnly }: Rule) => {
      if (
        operation === 'get' &&
        getValueOnly &&
        (name === 'success' || (name === 'response' && frame.ack !== undefined))
      )
        return false;
      if (operation === 'set' && setAckOnly && name === 'response') return false;
      const captures = matcher.match(frame.text);
      if (!captures) return false;
      for (const k of secrets)
        if (Object.hasOwn(captures, k)) {
          captures[k] = '********';
          frame.text = '[敏感字段已隐藏]';
          frame.rawBytes = new TextEncoder().encode(frame.text + '\n');
        }
      const response = name === 'response' || name === 'unsolicited';
      Object.assign(frame, {
        id,
        captures,
        kind: name === 'error' ? 'error' : 'ack',
        unsolicited: name === 'unsolicited',
        value: response ? valueOf(captures) : undefined,
        ack: response ? undefined : name === 'success',
        seq: typeof captures.seq === 'number' ? captures.seq : frame.seq,
        parseError: undefined,
        samples: undefined,
      });
      return true;
    };
    if (local?.some(tryRule) || this.reports.some((r) => r.id !== pending && tryRule(r))) return;
    // A custom rule replaces the generic recognizer for that part of the transaction.
    const rules = frame.id ? this.byId.get(frame.id) : local;
    if (!rules) return;
    if (rules.some((r) => r.name === 'response')) delete frame.value;
    if (rules.some((r) => r.name === (frame.ack ? 'success' : 'error'))) delete frame.ack;
  }
}
