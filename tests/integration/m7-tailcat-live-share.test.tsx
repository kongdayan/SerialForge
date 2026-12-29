import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App } from '../../src/app/App';
import { TopInstrumentBar } from '../../src/features/connections/TopInstrumentBar';
import { SessionRuntime } from '../../src/core/session/SessionRuntime';
import { GenericSerialSimulatorTransport } from '../../src/core/transport/simulator/GenericSerialSimulatorTransport';
import { genericSerialProfile } from '../../src/profiles/builtin/genericSerialProfile';
import { addSession, sessionAt, sessions, switchSession, useBench } from '../../src/stores/workbench';
import {
  activeShare,
  defaultDisclosure,
  startShare,
  stopShare,
} from '../../src/core/tailcat/TailcatShareHost';
import { InMemoryTailcatHub } from '../../src/core/tailcat/InMemoryTailcatHub';
import { setTailcatBackendFactoryForTests } from '../../src/core/tailcat/TailcatWorkerClient';
import { RemoteViewerSession, takeRemoteViewerRoute } from '../../src/core/tailcat/RemoteViewerSession';
import {
  FrameType as F,
  encodeFrame,
  TailcatFrameReader,
  VIEWER_ALLOWED_TYPES,
  PROTOCOL,
  WINDOW_BYTES,
} from '../../src/core/tailcat/TailcatProtocol';
import { scrubTerminalLine } from '../../src/core/tailcat/TailcatRedactor';

class Input extends GenericSerialSimulatorTransport {
  feed(text: string) {
    this.receive(new TextEncoder().encode(text));
  }
}
let hub: InMemoryTailcatHub;
const viewers: RemoteViewerSession[] = [];
const runtimes: SessionRuntime[] = [];
const advance = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
beforeEach(() => {
  vi.useFakeTimers();
  hub = new InMemoryTailcatHub();
  setTailcatBackendFactoryForTests(hub.factory);
});
afterEach(async () => {
  cleanup();
  stopShare();
  viewers.splice(0).forEach((v) => v.dispose());
  await Promise.all(runtimes.splice(0).map((r) => r.disconnect()));
  switchSession(0);
  setTailcatBackendFactoryForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
async function host(runtime = sessions.simulator) {
  await runtime.connect();
  runtimes.push(runtime);
  return startShare({ runtime, slotIndex: 0 });
}
async function join(addr = activeShare!.listener!.addr) {
  const v = new RemoteViewerSession(addr);
  viewers.push(v);
  await v.connect();
  await advance();
  return v;
}
it('scrubs the route before confirmation and streams the host clock, measurements and scoped UI', async () => {
  const share = await host();
  history.replaceState(null, '', '/SerialForge/?x=1#tc=' + share.listener!.addr);
  const viewer = takeRemoteViewerRoute()!;
  viewers.push(viewer);
  expect(location.hash).toBe('');
  expect(location.search).toBe('?x=1');
  render(<App viewer={viewer} />);
  expect(hub.dials).toBe(0);
  fireEvent.click(screen.getByText('接入实时数据流'));
  await advance(500);
  expect(viewer.state).toBe('connected');
  expect(viewer.welcome).toMatchObject({ protocol: PROTOCOL, disclosure: defaultDisclosure });
  expect(viewer.metricsRows[0]!.count).toBeGreaterThan(0);
  expect(viewer.ring.total).toBe(50);
  for (let i = 0; i < 50; i++) {
    expect(viewer.ring.time(i)).toBe(share.runtime.ring.time(i));
    expect(viewer.ring.get(i, 0)).toBe(share.runtime.ring.get(i, 0));
  }
  expect(screen.getByText('只读远程终端 · 硬件发送已物理隔离')).toBeTruthy();
  expect(screen.queryByText('AT 指令库')).toBeNull();
  fireEvent.click(screen.getByText('实时数据解析'));
  expect(screen.getByText('导出解析数据 (.csv)')).toBeTruthy();
  fireEvent.click(screen.getByText('与终端分屏'));
  expect(document.querySelector('.middle.split')).toBeTruthy();
  fireEvent.click(screen.getByText('断开并退出远程视图'));
  expect(viewer.state).toBe('closed');
  expect(screen.getByText('自动脚本')).toBeTruthy();
});
it('publishes assembled scrubbed records only, clearing policy history even for later viewers', async () => {
  const port = new Input();
  const h = await host(new SessionRuntime(port));
  const v = await join();
  const feed = () => {
    port.feed('wifi_p');
    port.feed('wd=SuperSecret123\r\n');
  };
  feed();
  await advance(50);
  expect(v.logs.view().length).toBe(0);
  h.setDisclosure({ ...defaultDisclosure, sanitizedTerminal: true });
  port.feed('wifi_p');
  await advance();
  expect(v.logs.view().length).toBe(0);
  port.feed('wd=SuperSecret123\r\n');
  await advance(50);
  expect(v.logs.view('log').length).toBe(1);
  expect(v.logs.view('log').at(0)!.text).toBe('wifi_pwd=[已脱敏]');
  expect(new TextDecoder().decode(v.logs.view('log').at(0)!.rawBytes)).not.toContain('SuperSecret123');
  const second = await join();
  expect(second.logs.view('log').at(0)!.text).toBe('wifi_pwd=[已脱敏]');
  h.setDisclosure(defaultDisclosure);
  await advance();
  expect(v.logs.view().length).toBe(0);
  expect(second.logs.view().length).toBe(0);
  h.setDisclosure({ ...defaultDisclosure, sanitizedTerminal: true });
  expect((await join()).logs.view().length).toBe(0);
  for (const key of [
    'password',
    'passwd',
    'pwd',
    'secret',
    'token',
    'api_key',
    'apikey',
    'psk',
    'auth',
    'wifi_pass',
  ]) {
    expect(scrubTerminalLine('{"' + key + '":"hide this"}')).not.toContain('hide this');
  }
});
it('keeps S1 pinned while S2 changes and never persists remote metadata', async () => {
  const h = await host();
  const key = 'serialforge.extractorRules.v2';
  const before = localStorage.getItem(key);
  const profile = useBench.getState().profile;
  addSession();
  switchSession(0);
  switchSession(1);
  const second = useBench.getState().runtime;
  await second.connect();
  runtimes.push(second);
  useBench.getState().slot.transports.simulator.injectStepPulse(90);
  const profile2 = useBench.getState().profile;
  const save = vi.spyOn(Storage.prototype, 'setItem');
  const v = await join();
  render(<TopInstrumentBar />);
  await advance(500);
  expect(screen.getByText('分享中 · S1 (1/3)')).toBeTruthy();
  expect(v.ring.get(0, 0)).toBe(h.runtime.ring.get(0, 0));
  expect(second.ring.get(0, 0)).toBeGreaterThan(80);
  expect(v.metricsRows[0]!.value).toBeLessThan(2);
  expect(save).not.toHaveBeenCalled();
  expect(localStorage.getItem(key)).toBe(before);
  expect(sessionAt(0)!.profile).toBe(profile);
  expect(sessionAt(1)!.profile).toBe(profile2);
  await h.runtime.disconnect();
  expect(activeShare).toBeUndefined();
});
it('isolates a stalled peer, caps admissions, reports whole record gaps and destroys the old address', async () => {
  const h = await host();
  h.setDisclosure({ ...defaultDisclosure, sanitizedTerminal: true });
  const addr = h.listener!.addr;
  const slow = await join(),
    healthy = await join(),
    third = await join();
  expect((await join()).state).toBe('error');
  expect(h.online).toBe(3);
  const [slowId] = h.viewers.keys();
  hub.paused.add(slowId!);
  for (let i = 0; i < 80; i++) {
    h.runtime.timeline('connect', 'x'.repeat(4096));
    await advance(50);
  }
  expect(h.viewers.get(slowId!)!.gap?.droppedRecords).toBeGreaterThan(0);
  expect(h.viewers.get(slowId!)!.sent).toBeLessThan(WINDOW_BYTES + 10000);
  expect(slow.gapCount).toBe(0);
  expect(healthy.gapCount).toBe(0);
  expect(healthy.ring.total).toBe(h.runtime.ring.total);
  expect(healthy.logs.view('log').length).toBe(80);
  hub.resume(slowId!);
  await advance(100);
  expect(slow.gapCount).toBe(1);
  expect(slow.droppedRecords).toBeGreaterThan(0);
  expect(slow.droppedSamples).toBeGreaterThan(0);
  render(<TopInstrumentBar />);
  fireEvent.click(screen.getByText('分享中 · S1 (3/3)'));
  fireEvent.click(screen.getAllByText('移除并封禁')[2]!);
  await advance(200);
  expect(third.state).toBe('error');
  fireEvent.click(screen.getByText('停止并销毁链接'));
  await advance();
  expect(hub.disposed.size).toBeGreaterThanOrEqual(4);
  expect(healthy.state).toBe('error');
  expect((await join(addr)).state).toBe('error');
});
it('rejects malformed fragments without constructing a backend or dialing', () => {
  const factory = vi.fn(hub.factory);
  setTailcatBackendFactoryForTests(factory);
  history.replaceState(null, '', '/#tc=tcBad%2Ftoken');
  const v = takeRemoteViewerRoute()!;
  render(<App viewer={v} />);
  expect(location.hash).toBe('');
  expect(screen.getByRole('alert').textContent).toContain('无效');
  expect(screen.queryByText('接入实时数据流')).toBeNull();
  expect(factory).not.toHaveBeenCalled();
});
it('decimates JustFloat at 50:1 with host timestamps and caps initial history at 500', async () => {
  const rt = new SessionRuntime(new Input(), {
    ...genericSerialProfile,
    enabledDemuxers: ['justfloat'],
    justFloatChannels: 4,
  });
  await host(rt);
  const v = await join();
  await advance(1000);
  expect(rt.ring.total).toBe(50000);
  expect(v.ring.total).toBe(1000);
  for (let i = 0; i < 1000; i++) {
    expect(v.ring.time(i)).toBe(rt.ring.time(i * 50));
    expect(v.ring.get(i, 0)).toBe(rt.ring.get(i * 50, 0));
  }
  const late = await join();
  expect(late.ring.total).toBe(500);
  expect(late.ring.time(0)).toBe(v.ring.time(500));
});
it('evicts silent clients and rejects host-only messages from viewers', async () => {
  const h = await host();
  const peer = hub.factory(() => {});
  const addr = h.listener!.addr;
  await peer.dial(addr);
  await advance(10000);
  expect(h.viewers.size).toBe(0);
  const { connId } = await peer.dial(addr);
  await peer.write(
    connId,
    encodeFrame(F.HELLO, { protocol: PROTOCOL, version: 1, initialCredits: WINDOW_BYTES }),
  );
  await peer.write(connId, encodeFrame(F.TEXT, { seq: 1, rev: 1, records: [] }));
  await advance();
  expect(h.viewers.size).toBe(0);
  peer.dispose();
});
it('checks headers before payloads and handles fragmentation, mixed endian values and strict metadata', () => {
  const reader = new TailcatFrameReader();
  const bytes = encodeFrame(F.SAMPLES, {
    rev: 15,
    seq: 2,
    channelCount: 1,
    baseTimeUs: 100,
    stepTimeUs: 0,
    timestamps: Float64Array.of(100, 4000),
    values: Float32Array.of(1, 2),
  });
  expect([...bytes.slice(0, 6)]).toEqual([83, 70, 4, 0, 0, 50]);
  expect([...bytes.slice(-4)]).toEqual([0, 0, 0, 64]);
  expect(reader.push(bytes.slice(0, 3))).toEqual([]);
  expect(reader.push(bytes.slice(3, 13))).toEqual([]);
  expect(reader.push(bytes.slice(13))[0]!.payload).toMatchObject({
    rev: 15,
    seq: 2,
    timestamps: Float64Array.of(100, 4000),
  });
  expect(() => new TailcatFrameReader(VIEWER_ALLOWED_TYPES).push(bytes)).toThrow();
  expect(() => new TailcatFrameReader().push(Uint8Array.of(83, 70, 4, 1, 0, 1))).toThrow();
  expect(() => new TailcatFrameReader().push(Uint8Array.of(0, 0, 4, 0, 0, 1))).toThrow();
  expect(() => new TailcatFrameReader().push(new Uint8Array(131073))).toThrow();
  expect(() => encodeFrame(F.CREDIT, WINDOW_BYTES + 1)).toThrow();
  const column = {
    id: 'a',
    name: 'a',
    unit: '',
    precision: 2,
    color: 'cyan',
    summary: 'JSON',
    pattern: 'secret',
  };
  expect(() =>
    encodeFrame(F.CONFIG, {
      rev: 2,
      effectiveSeq: 2,
      expiresAtMs: 1,
      channels: [],
      metricSchema: [column],
      disclosure: defaultDisclosure,
    }),
  ).toThrow();
});

it('enforces viewer silence, responds to heartbeats and expires without a new publication', async () => {
  const runtime = new SessionRuntime(new Input());
  const h = await startShare({
    slotIndex: 0,
    runtime,
    duration: 10,
    disclosure: { metrics: false, waveforms: false, sanitizedTerminal: false },
  });
  await expect(startShare({ slotIndex: 1, runtime })).rejects.toThrow();
  const v = await join();
  const silent = hub.factory(() => {});
  const { connId } = await silent.dial(h.listener!.addr);
  await silent.write(
    connId,
    encodeFrame(F.HELLO, { protocol: PROTOCOL, version: 1, initialCredits: WINDOW_BYTES + 100 }),
  );
  await advance(5050);
  expect(v.hostStale).toBe(true);
  expect(h.viewers.get(connId)!.credits).toBe(WINDOW_BYTES);
  await advance(40000);
  expect(h.online).toBe(1);
  expect(v.hostStale).toBe(false);
  expect(v.state).toBe('connected');
  vi.setSystemTime(h.expiresAtMs);
  await advance(100);
  expect(activeShare).toBeUndefined();
  expect(v.state).toBe('error');
  silent.dispose();
});
it('limits late history, applies live disclosure changes and releases listeners with the bound runtime', async () => {
  const runtime = new SessionRuntime(new Input());
  const h = await startShare({
    runtime,
    slotIndex: 0,
    disclosure: { ...defaultDisclosure, sanitizedTerminal: true },
  });
  for (let i = 0; i < 100; i++) runtime.timeline('connect', 'entry ' + i);
  const viewer = await join();
  expect(viewer.logs.view().length).toBe(60);
  expect(viewer.logs.view().at(0)?.text).toBe('entry 40');
  expect(viewer.welcome?.channels).toHaveLength(4);
  expect(viewer.welcome?.metricSchema).toHaveLength(4);
  h.setDisclosure({ metrics: false, waveforms: false, sanitizedTerminal: false });
  await advance();
  expect(viewer.welcome?.revision).toBe(2);
  expect(viewer.welcome?.channels).toEqual([]);
  expect(viewer.metricsRows).toEqual([]);
  expect(viewer.logs.view().length).toBe(0);
  runtime.release();
  expect(activeShare).toBeUndefined();
});
it('revokes a peer identity and keeps unrelated streams alive', async () => {
  const h = await host();
  const peer = hub.factory(() => {});
  const addr = h.listener!.addr;
  const { connId } = await peer.dial(addr);
  h.remove(connId, true);
  await expect(peer.dial(addr)).rejects.toThrow();
  expect((await join()).state).toBe('connected');
  peer.dispose();
});

it('uses the page subpath for WASM and terminates a pending Worker RPC on disposal', async () => {
  const messages: unknown[] = [];
  const terminate = vi.fn();
  class WorkerStub {
    terminate = terminate;
    postMessage(m: unknown) {
      messages.push(m);
    }
  }
  vi.doMock('../../src/workers/tailcat.worker?worker&inline', () => ({ default: WorkerStub }));
  try {
    const { BrowserTailcatWorkerBackend } = await import('../../src/core/tailcat/TailcatWorkerClient');
    history.replaceState(null, '', '/SerialForge/?view=1');
    const backend = new BrowserTailcatWorkerBackend(() => {});
    const pending = backend.init();
    await vi.dynamicImportSettled();
    expect(messages).toEqual([
      { id: 1, type: 'init', assetBaseUrl: location.origin + '/SerialForge/tailcat/' },
    ]);
    backend.dispose();
    expect(terminate).toHaveBeenCalledOnce();
    await expect(pending).rejects.toThrow();
  } finally {
    vi.doUnmock('../../src/workers/tailcat.worker?worker&inline');
  }
});
