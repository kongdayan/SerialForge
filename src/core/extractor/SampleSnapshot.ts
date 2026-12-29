import type { SessionRuntime } from '../session/SessionRuntime';
import type { Source } from '../../stores/workbench';
import type { Frame } from '../protocol/demux/BoundedStreamDemuxer';
import { parseHexBytes } from '../protocol/hex';

type Context = { runtime: SessionRuntime; index: number; source: Source };
export interface AgentOwner extends Omit<Context, 'index'> {
  sessionIndex: number;
  epoch: number;
  profileRevision: number;
  extractorRevision: number;
}
export function agentOwner({ runtime, index, source }: Context): AgentOwner {
  return {
    runtime,
    source,
    sessionIndex: index,
    epoch: runtime.sessionEpoch,
    profileRevision: runtime.profileRevision,
    extractorRevision: runtime.extractorRevision,
  };
}
export function requireOwner(owner: AgentOwner, context: Context) {
  const current = agentOwner(context);
  if ((Object.keys(owner) as (keyof AgentOwner)[]).some((k) => owner[k] !== current[k]))
    throw Error('原会话或配置已变化，请重新打开并验证');
}
export interface SampleFrame {
  direction: 'rx' | 'tx';
  text: string;
  bytes?: Uint8Array;
  frameId?: number;
  timestampUs?: number;
  written?: boolean;
}
export interface SampleSnapshot {
  owner: AgentOwner;
  frames: SampleFrame[];
  truncated: boolean;
  format: 'hex' | 'text';
}
const encoder = new TextEncoder();
export function freezeSamples(
  owner: AgentOwner,
  options: {
    paste?: string;
    hex?: boolean;
    tx?: boolean;
    limit?: number;
    filter?: (frame: Frame) => boolean;
  } = {},
): SampleSnapshot {
  const { paste, hex, tx, limit = 500, filter } = options;
  const view = owner.runtime.logs.view();
  const lines = paste?.split(/\r\n?|\n/);
  const frames: SampleFrame[] = [];
  let budget = 256 * 1024,
    truncated = false;
  for (let i = (lines?.length ?? view.length) - 1; i >= 0; i--) {
    const f = lines ? undefined : view.at(i);
    if (
      f &&
      (f.direction === 'event' ||
        (f.direction === 'tx' && !tx) ||
        f.epoch !== owner.epoch ||
        (filter && !filter(f)))
    )
      continue;
    const text = f?.text ?? lines?.[i] ?? '';
    if (!text.trim() && !hex) continue;
    if (!f && !text.trim()) continue;
    if (frames.length >= Math.min(limit, 500) || text.length > budget) {
      truncated = true;
      break;
    }
    const bytes = hex ? (f ? f.rawBytes.slice() : parseHexBytes(text)) : undefined;
    budget -= Math.max(encoder.encode(text).length, bytes?.length ?? 0);
    if (budget < 0) {
      truncated = true;
      break;
    }
    frames.push({
      direction: f?.direction === 'tx' ? 'tx' : 'rx',
      text,
      bytes,
      frameId: f?.frameId,
      timestampUs: f?.timestampUs,
      written: f?.written,
    });
  }
  // Recognize byte dumps only with repeated headers and explicit hex digits.
  const dump =
    !!lines &&
    !hex &&
    frames.length > 1 &&
    frames.every((f) => /^[\da-f]{2}(?:\s*[\da-f]{2}){2,}$/i.test(f.text) && /[a-f]/i.test(f.text));
  if (dump) {
    const chunks = frames.map((f) => parseHexBytes(f.text)),
      first = chunks[0]!;
    if (chunks.every((c) => c.length === first.length && c[0] === first[0] && c[1] === first[1]))
      frames.forEach((f, i) => (f.bytes = chunks[i]));
  }
  return { owner, frames: frames.reverse(), format: hex || frames[0]?.bytes ? 'hex' : 'text', truncated };
}
