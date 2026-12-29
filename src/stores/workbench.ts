import { create } from 'zustand';
import { useEffect, useReducer } from 'react';
import { SessionRuntime } from '../core/session/SessionRuntime';
import { WebSerialTransport } from '../core/transport/serial/WebSerialTransport';
import { SmartScaleSimulatorTransport } from '../core/transport/simulator/SmartScaleSimulatorTransport';
import { serialDefaults, type SerialOpenOptions } from '../core/transport/types';
import {
  ProtocolTemplateEngine,
  defaults,
  compileManual,
  type CompiledTxPacket,
} from '../core/protocol/template/ProtocolTemplateEngine';
import { Priority } from '../core/transaction/TxScheduler';
import type { Eol } from '../core/protocol/eol';
import type { Dialect, Operation, Value } from '../profiles/schema/openThingSchema';
import { smartScaleProfile as profile } from '../profiles/builtin/smartScaleProfile';

export const simulator = new SmartScaleSimulatorTransport();
export const serial = new WebSerialTransport();
export const sessions = { simulator: new SessionRuntime(simulator), serial: new SessionRuntime(serial) };
const engine = new ProtocolTemplateEngine();
let seq = 0;
export type Source = keyof typeof sessions;
export type Selection = { id: string; operation: Operation } | { manual: true };
interface Workbench {
  source: Source;
  runtime: SessionRuntime;
  settings: SerialOpenOptions;
  dialect: Dialect;
  templates: typeof defaults;
  eol: Eol;
  manual: string;
  mode: 'ASCII' | 'HEX';
  selection: Selection;
  preview?: CompiledTxPacket;
  invalid?: string;
  error: string;
  theme: 'dark' | 'light';
  live: boolean;
}
export const useBench = create<Workbench>(() => ({
  source: 'simulator',
  runtime: sessions.simulator,
  settings: serialDefaults,
  dialect: profile.dialect,
  templates: defaults,
  eol: profile.eol,
  manual: '',
  mode: 'ASCII',
  selection: { id: 'weight.value', operation: 'get' },
  error: '',
  theme: 'dark',
  live: false,
}));
export const update = useBench.setState;
const read = useBench.getState;
export const message = (e: unknown) => update({ error: e instanceof Error ? e.message : String(e) });
export async function run(action: () => Promise<unknown>) {
  update({ error: '' });
  try {
    await action();
  } catch (e) {
    message(e);
  }
}
export function useRefresh(ms = 100) {
  const [, refresh] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    const timer = setInterval(refresh, ms);
    return () => clearInterval(timer);
  }, [ms]);
}
function compile(selection: Selection) {
  const { mode, eol, manual, runtime, dialect, templates } = read();
  if ('manual' in selection) return compileManual(manual, mode, eol);
  const { id, operation } = selection;
  const item = profile.attributes.find((a) => a.id === id) ?? profile.actions.find((a) => a.id === id);
  if (!item) throw Error('未知指令');
  return engine.compile({
    item,
    operation,
    value: runtime.items[id]!.draftValue,
    dialect,
    templates: templates[dialect],
    eol,
    seq: ++seq,
  });
}
function sameSelection(a: Selection, b: Selection) {
  return 'manual' in a ? 'manual' in b : 'id' in b && a.id === b.id && a.operation === b.operation;
}
export function select(selection: Selection = read().selection) {
  if (read().preview && sameSelection(selection, read().selection)) return;
  refreshPreview(selection);
}
function refreshPreview(selection: Selection) {
  try {
    update({ selection, preview: compile(selection), invalid: undefined });
  } catch (error) {
    update({
      selection,
      preview: undefined,
      invalid: error instanceof Error ? error.message : String(error),
    });
  }
}
export function configure(changes: Partial<Workbench>) {
  update(changes);
  refreshPreview(read().selection);
}
export function draft(id: string, value: Value) {
  read().runtime.items[id]!.draftValue = value;
  refreshPreview({ id, operation: 'set' });
}
export function dispatch(selection: Selection, priority?: Priority) {
  select(selection);
  const { preview, runtime, invalid } = read();
  if (!preview) {
    message(invalid);
    return;
  }
  void run(() => runtime.send(preview, priority));
  if (preview.id) refreshPreview(selection);
}
export function pollAll() {
  const { runtime } = read();
  void run(async () => {
    const packets = profile.attributes.map(({ id }) => compile({ id, operation: 'get' }));
    await Promise.all(packets.map((p) => runtime.send(p, Priority.PollAll)));
  });
}
export function changeSource(source: Source) {
  const { runtime } = read();
  void run(async () => {
    await runtime.disconnect();
    configure({
      source,
      runtime: sessions[source],
      manual: '',
      live: false,
      selection: { id: 'weight.value', operation: 'get' },
    });
  });
}
select();
