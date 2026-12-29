import { it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { SessionRuntime } from '../../src/core/session/SessionRuntime';
import { TransportBase, type TransportConnectOptions } from '../../src/core/transport/types';
import { TransparentBridge } from '../../src/core/session/TransparentBridge';
import { ProbeRunner } from '../../src/core/discovery/ProbeRunner';
import { commandItem } from '../../src/core/discovery/CommandInference';
import { compileManual } from '../../src/core/protocol/template/ProtocolTemplateEngine';
import { agentOwner, freezeSamples, requireOwner } from '../../src/core/extractor/SampleSnapshot';
import {
  addSession,
  autoPoll,
  changeSource,
  patchProfileItems,
  pollAll,
  sessionAt,
  switchSession,
  update,
  useBench,
} from '../../src/stores/workbench';
import { createBlankHardwareProfile } from '../../src/profiles/builtin/blankHardwareProfile';
import { genericSerialProfile } from '../../src/profiles/builtin/genericSerialProfile';
import {
  hardwareProfiles,
  assignHardwareProfile,
  assignedProfile,
} from '../../src/profiles/hardwareProfileStore';
import type { Attribute } from '../../src/profiles/schema/openThingSchema';
import { ThingModelPanel, PreviewBar } from '../../src/features/thing-model/ThingModelPanel';
import { BindAttributeModal } from '../../src/features/protocol-playground/ProtocolPlaygroundModal';
import { PollControls } from '../../src/features/connections/SessionTools';
import { StreamConsole } from '../../src/renderers/terminal/StreamConsole';
import { OscilloscopeCanvas } from '../../src/renderers/scope/OscilloscopeCanvas';
import { RemoteViewerSession } from '../../src/core/tailcat/RemoteViewerSession';
import { LiveDataExtractorPanel } from '../../src/features/extractor/LiveDataExtractorPanel';

class Port extends TransportBase {
  id = 'port';
  label = 'M9';
  kind = 'web-serial' as const;
  capabilities = {
    baudChangeMode: 'unsupported',
    canControlSignals: false,
    canReadSignals: false,
    supportsRawBinary: true,
    configuredChunkBytes: null,
    verifiedChunkBytes: null,
    negotiatedMtu: null,
  } as const;
  async connect(options: TransportConnectOptions) {
    this.epoch = options.sessionEpoch!;
    this.transition('connected');
  }
  async disconnect() {
    this.transition('disconnected');
  }
  write = vi.fn(async (_: Uint8Array) => {});
  feed(line: string) {
    this.receive(new TextEncoder().encode(line));
  }
}
const initial = useBench.getInitialState();
const read = useBench.getState;
const plan = { command: 'AT+CLAC' as const, eol: 'CRLF' as const };
const manual = compileManual('A', 'ASCII', 'LF');
const attr = commandItem('VER', 'get', 'AT+VER?', 'CRLF', '+VER:{{rest:value}}') as Attribute;
let runtime: SessionRuntime, port: Port;
const advance = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
beforeEach(async () => {
  vi.useFakeTimers();
  localStorage.clear();
  useBench.setState(initial, true);
  port = new Port();
  runtime = new SessionRuntime(port, undefined, 0);
  runtime.extractor.replaceRules([]);
  update({
    source: 'serial',
    runtime,
    profile: runtime.profile,
    selection: { manual: true },
    manual: '',
    preview: undefined,
  });
  await runtime.connect();
});
afterEach(async () => {
  cleanup();
  await runtime.disconnect();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useBench.setState(initial, true);
  localStorage.clear();
});
it('initializes every slot by source and preserves measurements but isolates profile edits', async () => {
  useBench.setState(initial, true);
  addSession();
  addSession();
  addSession();
  for (let i = 0; i < 4; i++) {
    const { runtimes } = sessionAt(i)!.slot;
    for (const source of ['serial', 'usb', 'ble', 'websocket'] as const) {
      expect(runtimes[source].profile).toEqual(createBlankHardwareProfile());
      expect(runtimes[source].origin).toBe('blank');
      for (const c of runtimes[source].profile.channels) {
        expect(c.unit).toBe('');
        expect(c.attributeId).toBeUndefined();
      }
    }
    for (const source of ['simulator', 'replay'] as const)
      expect(runtimes[source].profile).toEqual(genericSerialProfile);
  }
  read().runtime.extractor.set({ id: 'v', name: 'v', mode: 'prefix', prefix: 'V=' });
  changeSource('serial');
  await advance();
  expect(read().runtime.extractor.points.has('v')).toBe(true);
  expect(read().selection).toEqual({ manual: true });
  patchProfileItems({ attributes: [attr] });
  changeSource('simulator');
  await advance();
  expect(read().profile).toEqual(genericSerialProfile);
  changeSource('serial');
  await advance();
  expect(read().profile.attributes[0]?.key).toBe('VER');
  switchSession(0);
});
it('keeps live channel identity, reconciles state, cleans selections and rejects invalid edits atomically', () => {
  const channels = runtime.profile.channels;
  patchProfileItems({ attributes: [attr] });
  const state = runtime.items.ver!;
  expect(state).toEqual({ txStatus: 'idle' });
  state.reportedValue = '1';
  const action = commandItem('RST', 'exec', 'AT+RST', 'CRLF');
  patchProfileItems({ actions: [action] });
  expect(runtime.items.ver).toBe(state);
  expect(runtime.profile.channels).toBe(channels);
  expect(() => patchProfileItems({ attributes: [attr, { ...attr, id: 'other' }] })).toThrow('重复');
  expect(() => patchProfileItems({ attributes: [{ ...attr, tx: { get: '{{bad}}' } }] })).toThrow();
  expect(runtime.items.ver).toBe(state);
  patchProfileItems({ attributes: [] });
  expect(runtime.items.ver).toBeUndefined();
  expect(read().preview?.previewText).toBe('AT+RST\r\n');
  patchProfileItems({ actions: [] });
  expect(read().selection).toEqual({ manual: true });
  expect(runtime.state).toBe('connected');
});
it('creates a live RX-only binding from an empty table, never polls and upgrades only on explicit input', async () => {
  update({ binding: { template: 'TEMP={{number:value}}°C', line: 'TEMP=25°C' } });
  render(
    <>
      <BindAttributeModal />
      <ThingModelPanel />
      <PollControls />
      <PreviewBar />
    </>,
  );
  expect(screen.getByText('在终端输入指令或选择参数项以预览发送帧')).toBeTruthy();
  expect(screen.getByText('新建仅上报字段并绑定')).toBeTruthy();
  fireEvent.click(screen.getByText('保存绑定'));
  expect(runtime.profile.attributes).toHaveLength(0);
  expect(runtime.bindings[0]).toMatchObject({ id: 'temp', type: 'number', unit: '°C' });
  port.feed('TEMP=26.6°C\n');
  act(() => {
    pollAll();
    autoPoll(250, true);
  });
  await advance(700);
  expect(screen.getByText('26.60')).toBeTruthy();
  expect((screen.getByLabelText('自动轮询') as HTMLInputElement).disabled).toBe(true);
  expect(port.write).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('编辑'));
  fireEvent.change(screen.getByLabelText(/能力/), { target: { value: 'attribute' } });
  fireEvent.change(screen.getByLabelText(/GET/), { target: { value: 'get temp' } });
  fireEvent.click(screen.getByText('验证并保存'));
  expect(runtime.bindings).toHaveLength(0);
  expect(runtime.profile.attributes[0]?.access).toEqual(['get']);
  expect(port.write).not.toHaveBeenCalled();
});
it('freezes current epoch, rejects changed owners and ignores subsequent RX', async () => {
  port.feed('OLD=1\n');
  await runtime.disconnect();
  await runtime.connect();
  port.feed('T=2\n');
  const owner = agentOwner(read()),
    snapshot = freezeSamples(owner);
  port.feed('T=3\n');
  expect(snapshot.frames.map((f) => f.text)).toEqual(['T=2']);
  runtime.extractor.set({ mode: 'prefix', prefix: 'T=', id: 't', name: 't' });
  expect(() => requireOwner(owner, read())).toThrow();
  const next = agentOwner(read());
  addSession();
  expect(() => requireOwner(next, read())).toThrow();
});
it('does not probe on mount or opening the dialog, arms before synchronous RX, blocks interleaving', async () => {
  render(<ThingModelPanel />);
  fireEvent.click(screen.getByText(/🔍 主动查询/));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.change(dialog.getByLabelText(/单条指令/), { target: { value: 'AT+CLAC' } });
  expect(dialog.getByText(/41 54 2B 43 4C 41 43 0D 0A/)).toBeTruthy();
  expect(port.write).not.toHaveBeenCalled();
  port.write.mockImplementationOnce(async () => port.feed('+VER?\r\nOK\r\n'));
  await act(async () => {
    fireEvent.click(dialog.getByText('开始发送探测帧'));
    await expect(runtime.send(manual)).rejects.toThrow('探测');
  });
  await advance();
  expect(port.write).toHaveBeenCalledTimes(1);
  expect(new TextDecoder().decode(port.write.mock.calls[0]![0])).toBe('AT+CLAC\r\n');
  expect(dialog.getByText('查询')).toBeTruthy();
  expect(runtime.profile.attributes).toHaveLength(0);
  fireEvent.click(dialog.getByRole('checkbox'));
  fireEvent.click(dialog.getByText('导入所选项（不发送）'));
  expect(runtime.profile.attributes[0]?.key).toBe('VER');
  expect(port.write).toHaveBeenCalledTimes(1);
});
it.each(['cancel', 'disconnect', 'timeout', 'switch'])(
  'cleans up exclusive probing on %s without retries',
  async (how) => {
    const runner = new ProbeRunner(runtime),
      controller = new AbortController();
    const result = runner.run(plan, controller.signal);
    const check = expect(result).rejects.toThrow();
    await advance();
    if (how === 'cancel') controller.abort();
    if (how === 'disconnect') await runtime.disconnect();
    if (how === 'switch') addSession();
    await advance(1200);
    await check;
    expect(runtime.probing).toBe(false);
    expect(port.write).toHaveBeenCalledTimes(1);
    port.feed('OK\n');
    if (how !== 'disconnect') await runtime.send(manual);
    await runtime.disconnect();
    expect(vi.getTimerCount()).toBe(0);
  },
);
it('rejects active scheduler jobs, polling and bridge traffic and accepts a quiet no-EOL reply', async () => {
  const other = new SessionRuntime(new Port());
  await other.connect();
  const bridge = new TransparentBridge();
  bridge.start(runtime, other);
  await expect(runtime.runExclusiveProbe(plan)).rejects.toThrow('忙');
  bridge.stop();
  await other.disconnect();
  patchProfileItems({ attributes: [attr] });
  autoPoll(250, true);
  await expect(runtime.runExclusiveProbe(plan)).rejects.toThrow('忙');
  autoPoll(0, false);
  const send = runtime.send(manual);
  await expect(runtime.runExclusiveProbe(plan)).rejects.toThrow('忙');
  await send;
  port.write.mockImplementationOnce(async () => port.feed('OK'));
  const probe = runtime.runExclusiveProbe({ ...plan, eol: 'NONE' });
  await advance(90);
  expect(await probe).toEqual(['OK']);
});
it('updates visible plotted tracks immediately from a frozen terminal snapshot, with no network', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  port.feed('T=25.4C\n');
  render(
    <>
      <StreamConsole />
      <OscilloscopeCanvas />
    </>,
  );
  fireEvent.click(screen.getByText('✨ 智能提取测点'));
  const d = within(screen.getByRole('dialog'));
  port.feed('T=33C\n');
  await advance(100);
  expect(d.getByText(/命中 1\/1/)).toBeTruthy();
  fireEvent.click(d.getByLabelText('波形 T'));
  fireEvent.click(d.getByLabelText(/同步在/));
  fireEvent.click(d.getByText('应用 1 个测点'));
  expect(screen.getByRole('button', { name: '通道 T' }).getAttribute('aria-pressed')).toBe('true');
  expect(runtime.bindings).toHaveLength(1);
  expect(fetch).not.toHaveBeenCalled();
  act(() => runtime.extractor.delete(runtime.bindings[0]!.ruleId));
  expect(screen.queryByRole('button', { name: '通道 T' })).toBeNull();
});
it('presents the exact redaction preview only on opt-in, and hides all agent controls from viewers', () => {
  port.feed('OK+Get:445566\nV=3\n');
  const view = render(<LiveDataExtractorPanel />);
  fireEvent.click(screen.getByText('✨ 智能日志生成测点'));
  expect(screen.queryByText('调用 AI 模型增强解析')).toBeNull();
  fireEvent.click(screen.getByLabelText(/可选 AI/));
  expect(screen.getByText('即将发送的脱敏样本预览')).toBeTruthy();
  expect(screen.getByRole('dialog').textContent).not.toContain('445566');
  view.unmount();
  const viewer = new RemoteViewerSession('unused');
  render(<StreamConsole remote={viewer} />);
  expect(screen.queryByText(/智能提取|调用 AI|主动查询/)).toBeNull();
  viewer.dispose();
});
it('round trips named profiles with linked rules and applies shared profiles only on request', async () => {
  await runtime.disconnect();
  runtime.extractor.set({ id: 'x', name: 'X', mode: 'prefix', prefix: 'X=' });
  runtime.bindings = [{ id: 'x', name: 'X', ruleId: 'x', type: 'number', group: 'channel' }];
  update({ pendingSharedProfile: genericSerialProfile });
  render(<ThingModelPanel />);
  fireEvent.change(screen.getByPlaceholderText('设备配置名称'), { target: { value: 'Bench A' } });
  fireEvent.click(screen.getByText('保存为新配置'));
  const entry = hardwareProfiles()[0]!;
  expect(entry.rules[0]?.id).toBe('x');
  assignHardwareProfile('serial', entry.id);
  expect(assignedProfile('serial')?.bindings[0]?.name).toBe('X');
  expect(assignedProfile('usb')).toBeUndefined();
  expect(runtime.profile.attributes).toHaveLength(0);
  fireEvent.click(screen.getByText('应用共享配置到当前串口设备'));
  expect(read().runtime.origin).toBe('shared');
  fireEvent.click(screen.getByText('载入'));
  expect(read().runtime.origin).toBe('saved');
  expect(read().runtime.bindings[0]?.ruleId).toBe('x');
  fireEvent.click(screen.getByText('删除配置'));
  fireEvent.click(screen.getByText('确认删除配置'));
  expect(hardwareProfiles()).toHaveLength(0);
});

it('creates, edits and deletes an action without writing or losing a connected session', () => {
  render(<ThingModelPanel />);
  fireEvent.click(screen.getByText(/手动新增参数/));
  fireEvent.change(screen.getByLabelText('能力'), { target: { value: 'exec' } });
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '状态' } });
  fireEvent.change(screen.getByLabelText('标识'), { target: { value: 'status' } });
  fireEvent.change(screen.getByLabelText('执行指令'), { target: { value: 'status' } });
  fireEvent.click(screen.getByText('验证并保存'));
  expect(runtime.items.status?.txStatus).toBe('idle');
  fireEvent.click(screen.getByText('编辑'));
  fireEvent.change(screen.getByLabelText('执行指令'), { target: { value: 'show status' } });
  fireEvent.click(screen.getByText('验证并保存'));
  expect(read().preview?.previewText).toBe('show status\r\n');
  fireEvent.click(screen.getByText('编辑'));
  fireEvent.click(screen.getByLabelText('确认删除'));
  fireEvent.click(screen.getByText('删除'));
  expect(runtime.items.status).toBeUndefined();
  expect(port.write).not.toHaveBeenCalled();
});
it('binds an unknown terminal quantity as a number with a unit without inventing TX', async () => {
  port.feed('TEMP=21.5°C\r\n');
  render(
    <>
      <StreamConsole />
      <BindAttributeModal />
    </>,
  );
  fireEvent.click(screen.getByText('绑定属性'));
  expect((screen.getByLabelText('单位') as HTMLInputElement).value).toBe('°C');
  fireEvent.click(screen.getByText('保存绑定'));
  port.feed('TEMP=25.1°C\r\n');
  await advance();
  expect(runtime.extractor.points.get('bound.temp')?.stats.value).toBe(25.1);
  expect(runtime.profile.attributes).toHaveLength(0);
  expect(port.write).not.toHaveBeenCalled();
});
it('extends the quiet window for late acknowledgements, does not release an ACK into the next command', async () => {
  const action = commandItem('TEST', 'exec', 'TEST', 'LF');
  patchProfileItems({ actions: [action] });
  const check = expect(runtime.runExclusiveProbe({ ...plan, timeoutMs: 20 })).rejects.toThrow('超时');
  await advance(25);
  await check;
  const command = runtime.command(action.id, 'exec');
  await advance(100);
  port.feed('OK\r\n');
  await advance(60);
  expect(port.write).toHaveBeenCalledTimes(1);
  await advance(110);
  expect(port.write).toHaveBeenCalledTimes(2);
  expect(runtime.items.test?.txStatus).toBe('pending');
  port.feed('OK\r\n');
  await command;
  expect(runtime.items.test?.txStatus).toBe('synced');
});
it('rejects a delayed model response after the owner changes', async () => {
  port.feed('T=23\n');
  let resolve!: (result: unknown) => void;
  const fetch = vi.fn(() => new Promise((r) => (resolve = r)));
  vi.stubGlobal('fetch', fetch);
  render(<LiveDataExtractorPanel />);
  fireEvent.click(screen.getByText('✨ 智能日志生成测点'));
  fireEvent.click(screen.getByLabelText(/可选 AI/));
  fireEvent.change(screen.getByLabelText('模型'), { target: { value: 'test' } });
  fireEvent.click(screen.getByText('调用 AI 模型增强解析'));
  expect(fetch).toHaveBeenCalledTimes(1);
  act(() => addSession());
  await act(async () => {
    resolve({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '{"fields":[{"field":"T","name":"stale"}]}' } }],
      }),
    });
    await vi.advanceTimersByTimeAsync(1);
  });
  expect(screen.queryByDisplayValue('stale')).toBeNull();
  expect(screen.getByText(/原会话或配置已变化/)).toBeTruthy();
  expect(runtime.extractor.points.size).toBe(0);
});
