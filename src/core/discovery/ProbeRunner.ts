import type { Eol } from '../protocol/eol';
import { compileManual } from '../protocol/template/ProtocolTemplateEngine';
import type { SessionRuntime } from '../session/SessionRuntime';

export const probeCommands = ['AT', 'AT+CLAC', 'help', '?'] as const;
export type ProbePlan = { command: (typeof probeCommands)[number]; eol: Eol; timeoutMs?: number };
export function probePacket({ command, eol }: ProbePlan) {
  if (!probeCommands.includes(command)) throw Error('未知探测指令');
  return compileManual(command, 'ASCII', eol, 'ascii');
}
export class ProbeRunner {
  constructor(private runtime: SessionRuntime) {}
  run(plan: ProbePlan, signal?: AbortSignal) {
    return this.runtime.runExclusiveProbe(plan, signal);
  }
}
