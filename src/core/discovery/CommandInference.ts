import type { Action, Attribute, Operation, OpenThingProfile } from '../../profiles/schema/openThingSchema';
import type { SampleSnapshot } from '../extractor/SampleSnapshot';
import { analyzeLogs } from '../extractor/LogRuleAgent';
import { EOL, type Eol } from '../protocol/eol';
import type { Item } from '../../profiles/profileValidation';
import { scrubAgentText } from '../agent/AgentRedactor';

export type CommandCandidate = {
  item: Item;
  operation: Operation;
  evidence: string;
  confidence: '高' | '中' | '低';
  warning?: string;
  checked: boolean;
  example?: string;
};
export function commandItem(
  key: string,
  operation: Operation,
  tx: string,
  eol: Eol,
  response?: string,
  success?: string,
  ack = false,
): Item {
  const completion = operation === 'get' ? (ack ? 'value-and-ack' : 'value-only') : 'ack-only';
  const item: Action = {
    key,
    legacyId: key,
    id: key.toLowerCase(),
    name: key,
    group: 'system',
    transaction: { completion, idempotent: false, timeoutMs: 1000, retry: 0 },
    tx: { [operation]: tx },
    operations: { [operation]: { eol, completion } },
    rx: { response, success, pendingOnly: true },
  };
  if (operation === 'exec') return item;
  return { ...item, type: 'string', access: [operation] };
}
export function mergeCommands(profile: OpenThingProfile, selected: CommandCandidate[]) {
  const attributes = profile.attributes.slice(),
    actions = profile.actions.slice();
  for (const { item } of selected) {
    if (!('access' in item)) {
      actions.push(item);
      continue;
    }
    const index = attributes.findIndex((a) => a.id === item.id);
    const old = attributes[index];
    if (!old) {
      attributes.push(item);
      continue;
    }
    if (old.key !== item.key || old.type !== item.type || old.access.some((op) => item.access.includes(op)))
      throw Error('重复指令 ' + item.name);
    const get = old.access.includes('get') ? old : item,
      set = get === item ? old : item;
    const joined: Attribute = {
      ...get,
      access: ['get', 'set'],
      tx: { ...get.tx, ...set.tx },
      operations: {
        get: { completion: get.transaction.completion, ...get.operations?.get },
        set: { completion: set.transaction.completion, ...set.operations?.set },
      },
      transaction: { ...get.transaction, idempotent: false, retry: 0 },
      rx: { ...get.rx, success: set.rx?.success ?? get.rx?.success },
    };
    attributes[index] = joined;
  }
  return { attributes, actions };
}
function eolOf(text: string): Eol {
  return (Object.keys(EOL) as Eol[]).find((k) => text.endsWith(EOL[k])) ?? 'NONE';
}
export function inferCommands(snapshot: SampleSnapshot) {
  const commands: CommandCandidate[] = [];
  const frames = snapshot.frames,
    used = new Set<number>();
  for (const [i, frame] of frames.entries()) {
    if (frame.direction !== 'tx' || frame.written === false) continue;
    const tx = frame.text.replace(/[\r\n\0]+$/, '');
    if (!tx || tx.length > 512 || /[\r\n\0]|{{|••|已隐藏/.test(tx) || scrubAgentText(tx) !== tx) continue;
    const at = /^AT\+([a-z][\w.-]*)(\?|=.+)$/i.exec(tx);
    const cli = /^get ([a-z][\w.-]*)$/i.exec(tx);
    let key = at?.[1] ?? cli?.[1],
      op: Operation = at?.[2]?.startsWith('=') ? 'set' : 'get';
    if (!key) {
      if (!tx.startsWith('{')) continue;
      try {
        const obj = JSON.parse(tx);
        if (!/^[a-z][\w.-]*$/i.test(obj.cmd ?? '') || typeof obj.cmd !== 'string') continue;
        key = obj.cmd as string;
        op = 'exec';
      } catch {
        continue;
      }
    }
    let ack = false,
      reply = '',
      response: string | undefined,
      failed = false;
    const evidence = [tx];
    for (let j = i + 1; j < Math.min(i + 16, frames.length); j++) {
      const f = frames[j]!;
      if (f.direction === 'tx' || (f.timestampUs ?? 0) - (frame.timestampUs ?? 0) > 2000000) break;
      const line = f.text.trim();
      if (line === tx) {
        used.add(j);
        continue;
      }
      if (/^ERROR\b/.test(line)) {
        failed = true;
        break;
      }
      if (line === 'OK') {
        ack = true;
        evidence.push(line);
        used.add(j);
        break;
      }
      if (op !== 'get' || reply || !line || scrubAgentText(line) !== line) continue;
      const prefix = '+' + key + ':';
      if (at && line.startsWith(prefix)) {
        reply = line.slice(prefix.length);
        response = prefix + '{{rest:value}}';
      } else if (cli && /^[+-]?[\d.]+(?:[eE][+-]?\d+)?$/.test(line) && Number.isFinite(+line)) {
        reply = line;
        response = '{{number:value}}';
      } else continue;
      used.add(j);
      evidence.push(line);
    }
    if (failed || (op === 'get' && !reply) || (op === 'set' && !ack)) continue;
    const item = commandItem(
      key,
      op,
      op === 'set' ? tx.slice(0, tx.indexOf('=') + 1) + '{{raw:value}}' : tx,
      eolOf(frame.text),
      response,
      undefined,
      ack,
    );
    if ('access' in item && cli) item.type = 'number';
    if (commands.some((c) => c.item.id === item.id && c.operation === op)) continue;
    commands.push({
      item,
      operation: op,
      evidence: evidence.join(' → '),
      confidence: op === 'exec' ? '低' : ack && reply && frame.written ? '高' : '中',
      checked: false,
      warning: op === 'get' ? undefined : op === 'set' ? '观察到写入，范围未知' : '动作可能改变设备状态',
    });
  }
  const rx = {
    ...snapshot,
    frames: frames.filter((f, i) => !used.has(i) && f.direction === 'rx' && !/^(OK|ERROR)$/.test(f.text)),
  };
  return { commands, passive: analyzeLogs(rx).candidates };
}
export function parseProbeResponses(lines: string[], eol: Eol, sent?: string) {
  const out = new Map<string, CommandCandidate>();
  if (lines.some((line) => /^ERROR\b/.test(line.trim()))) return [];
  if (sent === 'AT' && lines.some((line) => line.trim() === 'OK')) {
    out.set('AT', {
      item: commandItem('AT', 'exec', 'AT', eol),
      operation: 'exec',
      confidence: '中',
      checked: false,
      evidence: 'AT → OK',
      warning: '仅确认本次应答',
    });
  }
  for (const line of lines) {
    const help = /^(?:get [a-z][\w.-]*|help|\?)(?=\s{2,}|\s+-|$)/i.exec(line.trim())?.[0];
    for (const raw of help ? [help] : line.split(/[,;\s]+/)) {
      const m = /^(?:AT)?\+([A-Za-z][\w.-]*)(\?)?$/.exec(raw);
      const cli = help;
      if (!m && !cli) continue;
      const key = m?.[1] ?? (cli === '?' ? 'help' : cli!.split(' ').at(-1)!);
      if (/pin|pass|auth|secret|token/i.test(key)) continue;
      const operation = m?.[2] || cli?.startsWith('get ') ? 'get' : 'exec';
      const command = cli ?? 'AT+' + key + (m?.[2] ?? '');
      if (out.size < 64)
        out.set(command, {
          item: commandItem(key, operation, command, eol),
          operation,
          evidence: line,
          confidence: '低',
          checked: false,
          warning: '仅列出语法，执行前需核对固件手册',
        });
    }
  }
  return [...out.values()];
}
