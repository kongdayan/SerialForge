import { TransparentBridge } from '../core/session/TransparentBridge';
import { WebUsbSerialTransport } from '../core/transport/usb/WebUsbSerialTransport';
import { WebBluetoothTransport } from '../core/transport/ble/WebBluetoothTransport';
import { WebSocketBridgeTransport } from '../core/transport/websocket/WebSocketBridgeTransport';
import { ReplayTransport } from '../core/transport/replay/ReplayTransport';
import type { Capture } from '../core/recording/SessionRecorder';
import { cleanProfile } from '../profiles/urlCodec';
import { create } from 'zustand';
import { useEffect, useReducer } from 'react';
import { SessionRuntime } from '../core/session/SessionRuntime';
import { loadExtractorRules } from '../core/extractor/CustomExtractorEngine';
import { WebSerialTransport } from '../core/transport/serial/WebSerialTransport';
import { GenericSerialSimulatorTransport } from '../core/transport/simulator/GenericSerialSimulatorTransport';
import { serialDefaults, type SerialOpenOptions } from '../core/transport/types';
import {
  ProtocolTemplateEngine,
  defaults,
  compileManual,
  type ManualChecksum,
  type CompiledTxPacket,
} from '../core/protocol/template/ProtocolTemplateEngine';
import { Priority } from '../core/transaction/TxScheduler';
import type { Eol } from '../core/protocol/eol';
import type { Dialect, Operation, Value, OpenThingProfile } from '../profiles/schema/openThingSchema';
import { genericSerialProfile as profile } from '../profiles/builtin/genericSerialProfile';
import { DEFAULT_UI_PREFERENCES, type UiAppearance, type UiThemeId, type UiThemeMode } from '../themes/types';
import {
  loadUiPreferences,
  resolveSystemAppearance,
  resolveUiAppearance,
  saveUiPreferences,
  syncRootThemeAttributes,
} from '../themes/appearance';
import { getUiTheme } from '../themes/registry';

export const maxSessions = 4;
export const bridge = new TransparentBridge();
function createSlot(initialProfile = profile) {
  const transports = {
    simulator: new GenericSerialSimulatorTransport(),
    serial: new WebSerialTransport(),
    replay: new ReplayTransport(),
    usb: new WebUsbSerialTransport(),
    ble: new WebBluetoothTransport(),
    websocket: new WebSocketBridgeTransport(),
  };
  const initialRules = deferLocalRules ? undefined : loadExtractorRules();
  const runtimes = Object.fromEntries(
    Object.entries(transports).map(([name, transport]) => {
      const rt = new SessionRuntime(transport, initialProfile, 20, maxSessions);
      if (initialRules) rt.extractor.replaceRules(initialRules);
      return [name, rt];
    }),
  ) as Record<keyof typeof transports, SessionRuntime>;
  return { transports, runtimes, seq: 0 };
}
let deferLocalRules = globalThis.location?.hash.startsWith('#tc=') ?? false;
const firstSlot = createSlot();
export function resumeLocalWorkbench() {
  const current = read();
  if (
    current.count !== 1 ||
    current.source !== 'simulator' ||
    Object.values(firstSlot.runtimes).some((rt) => rt.sessionEpoch || rt.state !== 'disconnected')
  )
    return;
  if (deferLocalRules) {
    deferLocalRules = false;
    const rules = loadExtractorRules();
    for (const rt of Object.values(firstSlot.runtimes)) rt.extractor.replaceRules(rules);
  }
  void run(() => sessions.simulator.connect());
}
export const sessions = firstSlot.runtimes;
export const { simulator, serial, replay } = firstSlot.transports;
const engine = new ProtocolTemplateEngine();
export type Source = keyof typeof sessions;
export type Selection =
  | { id: string; operation: Operation }
  | { manual: true }
  | { quick: 'ASCII' | 'HEX'; text: string; eol?: Eol };

export function quickEol(selection: Extract<Selection, { quick: string }>, fallback: Eol) {
  return selection.quick === 'HEX' ? 'NONE' : (selection.eol ?? fallback);
}

interface Workbench {
  jump?: { from: 'scope' | 'console'; frameId: number; time: number };
  index: number;
  count: number;
  slot: ReturnType<typeof createSlot>;
  pollInterval: number;
  signals: { dtr: boolean; rts: boolean; brk: boolean };
  source: Source;
  profile: OpenThingProfile;
  playground: boolean;
  binding?: { template: string; line: string; id?: string };
  capture?: Capture;
  runtime: SessionRuntime;
  settings: SerialOpenOptions;
  pendingBaudRate?: number;
  dialect: Dialect;
  templates: typeof defaults;
  eol: Eol;
  manual: string;
  checksum: ManualChecksum;
  mode: 'ASCII' | 'HEX';
  selection: Selection;
  preview?: CompiledTxPacket;
  invalid?: string;
  error: string;
  notice: string;
  feedbackOpen: boolean;
  theme: UiAppearance;
  themeMode: UiThemeMode;
  uiTheme: UiThemeId;
  live: boolean;
}
function initialState(slot: ReturnType<typeof createSlot>, index: number): Workbench {
  const { profile } = slot.runtimes.simulator;
  return {
    slot,
    index,
    count: index + 1,
    pollInterval: 1000,
    signals: { dtr: false, rts: false, brk: false },
    source: 'simulator',
    profile,
    playground: false,
    runtime: slot.runtimes.simulator,
    settings: { ...serialDefaults },
    dialect: profile.dialect,
    templates: structuredClone(defaults),
    eol: profile.eol,
    manual: '',
    checksum: 'none',
    mode: 'ASCII',
    selection: { id: 'ch1.value', operation: 'get' },
    error: '',
    notice: '',
    feedbackOpen:
      typeof globalThis.location?.search === 'string' &&
      new URLSearchParams(globalThis.location.search).get('feedback') === '1',
    theme: resolveUiAppearance(DEFAULT_UI_PREFERENCES.theme),
    themeMode: DEFAULT_UI_PREFERENCES.theme,
    uiTheme: DEFAULT_UI_PREFERENCES.uiTheme,
    live: false,
  };
}
export const useBench = create<Workbench>(() => initialState(firstSlot, 0));
export const update = useBench.setState;
const read = useBench.getState;
let noticeTimer: ReturnType<typeof setTimeout> | undefined;
export function notify(text: string) {
  if (noticeTimer) clearTimeout(noticeTimer);
  update({ notice: text });
  if (text) {
    noticeTimer = setTimeout(() => {
      if (read().notice === text) update({ notice: '' });
    }, 2400);
  }
}
export function restoreUiPreferences() {
  const prefs = loadUiPreferences();
  const resolved = resolveUiAppearance(prefs.theme);
  update({ themeMode: prefs.theme, theme: resolved, uiTheme: prefs.uiTheme });
  syncRootThemeAttributes(prefs.uiTheme, resolved, prefs.theme);
}
export function setUiAppearance(mode: UiThemeMode) {
  const { uiTheme } = read();
  const resolved = resolveUiAppearance(mode);
  update({ themeMode: mode, theme: resolved });
  saveUiPreferences({ uiTheme, theme: mode });
  syncRootThemeAttributes(uiTheme, resolved, mode);
}
export function syncSystemAppearance() {
  const { uiTheme, themeMode } = read();
  if (themeMode !== 'system') return;
  const resolved = resolveSystemAppearance();
  update({ theme: resolved });
  syncRootThemeAttributes(uiTheme, resolved, themeMode);
}
export function setUiTheme(id: UiThemeId) {
  const resolved = getUiTheme(id).id;
  const { themeMode } = read();
  const resolvedAppearance = resolveUiAppearance(themeMode);
  update({ uiTheme: resolved, theme: resolvedAppearance });
  saveUiPreferences({ uiTheme: resolved, theme: themeMode });
  syncRootThemeAttributes(resolved, resolvedAppearance, themeMode);
}
// Only the active workspace is subscribed by React. Parked runtimes keep streaming.
const parked = new Map<number, Workbench>();
export function sessionAt(index: number) {
  return read().index === index ? read() : parked.get(index);
}
function focusSession(next: Workbench) {
  const current = read();
  parked.set(current.index, current);
  parked.delete(next.index);
  update(
    {
      ...next,
      count: Math.max(current.count, next.count),
      notice: current.notice,
      feedbackOpen: current.feedbackOpen,
      theme: current.theme,
      themeMode: current.themeMode,
      uiTheme: current.uiTheme,
    },
    true,
  );
  select();
}
export function addSession() {
  const { count } = read();
  if (count < maxSessions) focusSession(initialState(createSlot(structuredClone(profile)), count));
}
export function switchSession(index: number) {
  const target = parked.get(index);
  if (target && index < read().count) focusSession(target);
}
export const message = (e: unknown) => update({ error: e instanceof Error ? e.message : String(e) });
export async function run(action: () => Promise<unknown>) {
  const { index, runtime } = read();
  update({ error: '' });
  try {
    await action();
  } catch (e) {
    const owner = sessionAt(index);
    if (owner?.runtime !== runtime) return;
    if (read().index === index) message(e);
    else parked.set(index, { ...owner, error: e instanceof Error ? e.message : String(e) });
  }
}
export function useRefresh(ms = 100) {
  const [, refresh] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    if (!ms) return;
    const timer = setInterval(refresh, ms);
    return () => clearInterval(timer);
  }, [ms]);
}
function compile(selection: Selection, bench = read()) {
  const { mode, eol, manual, runtime, dialect, templates, profile, slot } = bench;
  if ('quick' in selection)
    return compileManual(selection.text, selection.quick, quickEol(selection, eol), profile.encoding);
  if ('manual' in selection) return compileManual(manual, mode, eol, profile.encoding, bench.checksum);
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
    encoding: profile.encoding,
    seq: ++slot.seq,
  });
}
export function cycleManual(ms: number) {
  const { runtime, index } = read();
  try {
    runtime.startCycle(ms, () => compile({ manual: true }, sessionAt(index)!));
  } catch (e) {
    message(e);
  }
}
function sameSelection(a: Selection, b: Selection) {
  if ('quick' in a) return 'quick' in b && a.quick === b.quick && a.text === b.text && a.eol === b.eol;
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
  if (changes.profile || changes.dialect || changes.eol || changes.templates) {
    const current = read();
    const { dialect, eol, templates, runtime } = { ...current, ...changes };
    const profile = { ...(changes.profile ?? current.profile), dialect, eol, templates };
    runtime.configure(profile);
    changes = { ...changes, profile };
  }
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
    const packets = runtime.profile.attributes
      .filter((a) => a.access.includes('get'))
      .map(({ id }) => compile({ id, operation: 'get' }));
    await Promise.all(packets.map((p) => runtime.send(p, Priority.PollAll)));
  });
}

export function autoPoll(interval: number, enabled: boolean) {
  const { runtime, index } = read();
  update({ pollInterval: interval });
  runtime.setPolling(
    interval,
    enabled ? (id) => compile({ id, operation: 'get' }, sessionAt(index)!) : undefined,
  );
}
function activate(source: Source, runtime: SessionRuntime) {
  const { profile } = runtime;
  const first = profile.attributes[0];
  const selection: Selection = first
    ? { id: first.id, operation: first.access[0] }
    : profile.actions[0]
      ? { id: profile.actions[0].id, operation: 'exec' }
      : { manual: true };
  update({
    source,
    runtime,
    profile,
    dialect: profile.dialect,
    eol: profile.eol,
    templates: { ...defaults, ...profile.templates },
    manual: '',
    checksum: 'none',
    live: false,
    playground: false,
    binding: undefined,
    jump: undefined,
  });
  refreshPreview(selection);
}
export function importProfile(input: OpenThingProfile) {
  const {
    source,
    runtime,
    slot: { runtimes: sessions },
  } = read();
  const currentRules = runtime.extractor.rules();
  const next = cleanProfile(input);
  runtime.release();
  const replacement = new SessionRuntime(runtime.transport, next, 20, maxSessions);
  replacement.extractor.replaceRules(currentRules);
  sessions[source] = replacement;
  activate(source, sessions[source]);
}
export function loadReplay(capture: Capture) {
  if (read().source !== 'replay') throw Error('请先选择回放');
  importProfile(capture.profile);
  read().slot.transports.replay.capture = capture;
}
export function setDemux(mode: 'line' | 'firewater' | 'justfloat') {
  const { source, runtime, profile } = read();
  const resume = source === 'simulator' && runtime.state === 'connected';
  return run(async () => {
    if (resume) await runtime.disconnect();
    if (read().runtime !== runtime) return;
    if (runtime.state !== 'disconnected') throw Error('请先断开设备');
    const enabledDemuxers =
      mode === 'justfloat'
        ? ['justfloat']
        : ['ndjson', 'line-matcher', ...(mode === 'firewater' ? ['firewater'] : [])];
    configure({ profile: { ...profile, enabledDemuxers, justFloatChannels: 4 } });
    runtime.clearTelemetry();
    if (resume) await runtime.connect();
  });
}
export function changeSource(source: Source) {
  const {
    runtime,
    profile,
    source: previous,
    slot: { runtimes: sessions },
  } = read();
  void run(async () => {
    const currentRules = runtime.extractor.rules();
    await runtime.disconnect();
    if (read().runtime !== runtime) return;
    runtime.release();
    if (previous !== 'replay' && source !== 'replay') {
      const next = sessions[source];
      if (next.profile.channels !== profile.channels)
        sessions[source] = new SessionRuntime(next.transport, profile, 20, maxSessions);
      else next.configure(profile);
    }
    sessions[source].extractor.replaceRules(currentRules);
    activate(source, sessions[source]);
  });
}
select();
