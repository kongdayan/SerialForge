import { z } from 'zod';
import type { SessionRuntime } from '../../core/session/SessionRuntime';
import { compileManual } from '../../core/protocol/template/ProtocolTemplateEngine';
import type { Value } from '../../profiles/schema/openThingSchema';

const id = z.string().regex(/^[a-zA-Z][\w.-]*$/);
const scalar = z.union([z.number().finite(), z.string().max(4096)]);
const simple = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('read'), id }).strict(),
  z.object({ kind: z.literal('exec'), id }).strict(),
  z
    .object({
      kind: z.literal('send'),
      text: z.string().min(1).max(4096),
      mode: z.enum(['ASCII', 'HEX']).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('expect'),
      text: z.string().min(1).max(4096),
      timeoutMs: z.number().int().positive().max(30000).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('assert'),
      id,
      op: z.enum(['eq', 'gt', 'gte', 'lt', 'lte', 'contains']),
      value: scalar,
    })
    .strict(),
  z.object({ kind: z.literal('delay'), ms: z.number().int().min(0).max(30000) }).strict(),
]);
type Action = z.infer<typeof simple>;
const repeat = z
  .object({
    kind: z.literal('repeat'),
    count: z.number().int().positive().max(100),
    steps: z.array(z.unknown()).min(1).max(256),
  })
  .strict();
function validate(input: unknown) {
  let count = 0;
  function parse(input: unknown, depth = 0): Step[] {
    if (depth > 5) throw Error('重复嵌套过深');
    return z
      .array(z.unknown())
      .min(1)
      .max(256)
      .parse(input)
      .map((raw) => {
        if (++count > 512) throw Error('执行步数超过 512');
        const loop = repeat.safeParse(raw);
        if (!loop.success) return simple.parse(raw);
        const nested: Step[] = [];
        for (let i = 0; i < loop.data.count; i++) nested.push(...parse(loop.data.steps, depth + 1));
        return { kind: 'repeat', steps: nested };
      });
  }
  return parse(input);
}
type Step = Action | { kind: 'repeat'; steps: Step[] };
export const standardQc: Action[] = [
  { kind: 'send', text: 'AT' },
  { kind: 'expect', text: 'OK', timeoutMs: 1000 },
  { kind: 'read', id: 'sys.ver' },
  { kind: 'read', id: 'ch1.gain' },
  { kind: 'exec', id: 'sys.ping' },
];
type Result = 'PASS' | 'FAIL';
type Row = { step: string; status: Result; ms: number; detail: string };
export type Report = { timestamp: string; sessionEpoch: number; status: Result; rows: Row[] };
function check(actual: Value | undefined, step: Extract<Action, { kind: 'assert' }>) {
  const { op, value } = step;
  if (op === 'eq') return actual === value;
  if (op === 'contains') return typeof actual === 'string' && actual.includes(String(value));
  if (typeof actual !== 'number' || typeof value !== 'number') return false;
  return op === 'gt'
    ? actual > value
    : op === 'gte'
      ? actual >= value
      : op === 'lt'
        ? actual < value
        : actual <= value;
}
function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });
}
export class QcRunner {
  constructor(private runtime: SessionRuntime) {}
  async run(input: unknown, progress?: (report: Report) => void, signal = new AbortController().signal) {
    const steps = validate(input);
    const r = this.runtime;
    if (r.state !== 'connected' || r.readOnly) throw Error('请选择可写会话');
    const report: Report = {
      timestamp: new Date().toISOString(),
      sessionEpoch: r.sessionEpoch,
      status: 'PASS',
      rows: [],
    };
    const values = new Map<string, Value | undefined>();
    const view = r.logs.view();
    let cursor = view.head + view.length;
    const guard = () => {
      signal.throwIfAborted();
      if (r.state !== 'connected' || report.sessionEpoch !== r.sessionEpoch) throw Error('会话已变更');
    };
    async function execute(step: Step) {
      const start = performance.now();
      const row: Row = {
        step: step.kind + ('id' in step ? ' ' + step.id : ''),
        ms: 0,
        status: 'PASS',
        detail: '',
      };
      try {
        guard();
        switch (step.kind) {
          case 'read':
            values.set(step.id, await r.command(step.id, 'get', undefined, signal));
            break;
          case 'exec':
            await r.command(step.id, 'exec', undefined, signal);
            break;
          case 'assert':
            if (!check(values.get(step.id), step)) throw Error('断言失败');
            break;
          case 'delay':
            await wait(step.ms, signal);
            break;
          case 'send':
            cursor = view.head + view.length;
            await r.send(
              compileManual(
                step.text,
                step.mode ?? 'ASCII',
                step.mode === 'HEX' ? 'NONE' : r.profile.eol,
                r.profile.encoding,
              ),
              undefined,
              signal,
            );
            break;
          case 'expect': {
            let found = false;
            do {
              guard();
              cursor = Math.max(cursor, view.head);
              while (cursor < view.head + view.length) {
                const f = view.at(cursor++ - view.head);
                if (f?.direction === 'rx' && f.text.includes(step.text)) {
                  found = true;
                  break;
                }
              }
              if (!found) await wait(15, signal);
            } while (!found && performance.now() - start < (step.timeoutMs ?? 1500));
            if (!found) throw Error('等待响应超时');
            break;
          }
          case 'repeat':
            for (const child of step.steps) if (!(await execute(child))) throw Error('重复步骤失败');
            break;
        }
        guard();
      } catch (e) {
        row.status = report.status = 'FAIL';
        row.detail = e instanceof Error ? e.message : '执行中断';
      }
      row.ms = Math.round(performance.now() - start);
      report.rows.push(row);
      progress?.({ ...report, rows: report.rows.slice() });
      return row.status === 'PASS';
    }
    if (r.probing || r.qcActive) throw Error('会话忙');
    function preflight(steps: Step[]) {
      for (const s of steps) {
        if (s.kind === 'repeat') preflight(s.steps);
        if (s.kind === 'read' || s.kind === 'exec') r.compile(s.id, s.kind === 'read' ? 'get' : 'exec');
      }
    }
    preflight(steps);
    r.qcActive = true;
    try {
      for (const step of steps) if (!(await execute(step))) break;
    } finally {
      r.qcActive = false;
    }
    return report;
  }
}
export function exportQc(report: Report, format: 'json' | 'csv' | 'md') {
  if (format === 'json') return JSON.stringify(report, null, 2);
  const rows = report.rows.map((r) => [r.step, r.status, String(r.ms), r.detail]);
  if (format === 'csv')
    return [
      'timestamp,epoch,result,step,status,ms,detail',
      ...rows.map((row) =>
        [report.timestamp, String(report.sessionEpoch), report.status, ...row]
          .map((x) => '"' + x.replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"')
          .join(','),
      ),
    ].join('\r\n');
  return [
    '# Serial test · ' + report.status,
    report.timestamp + ' · Epoch ' + report.sessionEpoch,
    '',
    '| Step | Status | ms | Detail |',
    '|---|---|---:|---|',
    ...rows.map((row) => '| ' + row.map((x) => x.replace(/[|<>\r\n]/g, ' ')).join(' | ') + ' |'),
  ].join('\n');
}
