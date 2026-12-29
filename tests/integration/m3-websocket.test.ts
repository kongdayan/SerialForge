// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  checkBridgeUrl,
  WebSocketBridgeTransport,
} from '../../src/core/transport/websocket/WebSocketBridgeTransport';
import { SessionRuntime } from '../../src/core/session/SessionRuntime';
import { clientClass, startBridge } from './bridgeHarness.mjs';

let bridge: Awaited<ReturnType<typeof startBridge>>;
let url: string;
const connect = (readOnly = false, token = 'test-token') =>
  new WebSocketBridgeTransport({ url, token, readOnly });
beforeEach(async () => {
  bridge = await startBridge();
  url = 'ws://127.0.0.1:' + (bridge.port || 8787);
  vi.stubGlobal('WebSocket', clientClass(bridge));
});
afterEach(async () => {
  await bridge.close();
  vi.unstubAllGlobals();
});

it('rejects unpaired clients and non-allowlisted Origins before UART access', async () => {
  const bad = connect(false, 'wrong');
  await expect(bad.connect()).rejects.toThrow(/Authentication/);
  expect(bad.state).toBe('disconnected');
  vi.stubGlobal('WebSocket', clientClass(bridge, 'https://other.invalid'));
  await expect(connect().connect()).rejects.toThrow(/Origin/);
});

it('locks the writer, mirrors binary bytes and signals to a read-only observer, then releases', async () => {
  const writer = connect(),
    observer = connect(true),
    next = connect();
  await writer.connect();
  await expect(next.connect()).rejects.toThrow(/writer/);
  const session = new SessionRuntime(observer);
  await session.connect();
  expect(session.readOnly).toBe(true);
  await expect(observer.write(Uint8Array.of(3))).rejects.toThrow(/只读/);
  await expect(observer.setSignals({ dtr: true })).rejects.toThrow(/只读/);
  await writer.setSignals({ dtr: true, rts: true });
  expect(await observer.getSignals()).toEqual({ cts: true, dsr: true, dcd: false, ri: false });
  const received: Uint8Array[] = [];
  for (const client of [writer, observer]) client.onChunk((c) => received.push(c.bytes));
  const bytes = Uint8Array.of(1, 0, 255, 0x80, 13, 10).subarray(1);
  await writer.write(bytes);
  await vi.waitFor(() => expect(received).toEqual([bytes, bytes]));
  await session.disconnect();
  await writer.disconnect();
  await next.connect();
  await next.disconnect();
});

it('enforces server-side observer restrictions even if a client ignores its local policy', async () => {
  const writer = connect(),
    observer = connect(true);
  await writer.connect();
  await observer.connect();
  observer.options.readOnly = false;
  await expect(observer.setSignals({ rts: true })).rejects.toThrow(/Read-only/);
  await vi.waitFor(() => expect(observer.state).toBe('fault'));
  expect((await writer.getSignals()).cts).toBe(false);
  await writer.disconnect();
});

it('bounds buffered bytes and flow credit and replenishes after backend consumption', async () => {
  const writer = connect();
  await writer.connect();
  writer.options.maxBufferedAmount = 1;
  await expect(writer.write(new Uint8Array(2))).rejects.toThrow(/bufferedAmount/);
  writer.options.maxBufferedAmount = 262144;
  const data = new Uint8Array(65536);
  const rx = vi.fn();
  writer.onChunk(rx);
  const sent = writer.write(data);
  await expect(writer.write(Uint8Array.of(1))).rejects.toThrow(/FLOW_CREDIT/);
  await sent;
  await vi.waitFor(() => expect(rx).toHaveBeenCalledTimes(1));
  await writer.getSignals();
  await writer.write(Uint8Array.of(1));
  await vi.waitFor(() => expect(rx).toHaveBeenCalledTimes(2));
  await writer.disconnect();
});

it('refuses mixed content and supports binary-only endpoints with no handshake', async () => {
  expect(() => checkBridgeUrl('ws://192.168.0.1', 'https:')).toThrow(/Mixed Content/);
  expect(checkBridgeUrl('ws://[::1]', 'https:')).toMatch(/::1/);
  bridge.wss.removeAllListeners('connection');
  const frames: boolean[] = [];
  bridge.wss.on('connection', (socket: WebSocket) => {
    socket.onmessage = (e) => {
      frames.push(typeof e.data !== 'string');
      socket.send(e.data);
    };
  });
  const raw = new WebSocketBridgeTransport({ url, protocol: 'raw' });
  const rx = vi.fn();
  raw.onChunk(rx);
  await raw.connect();
  await raw.write(Uint8Array.of(255, 2));
  await vi.waitFor(() => expect(rx).toHaveBeenCalledTimes(1));
  expect(frames).toEqual([true]);
  await raw.disconnect();
});

it('enforces the receive window on a custom backend and drops callbacks from a prior owner', async () => {
  await bridge.close();
  const emitters: Array<(bytes: Uint8Array) => void> = [];
  const backend = vi.fn((_: unknown, emit: (bytes: Uint8Array) => void) => {
    emitters.push(emit);
    return { close: vi.fn(), write: vi.fn(), set: vi.fn(), get: vi.fn() };
  });
  bridge = await startBridge(false, backend);
  url = 'ws://127.0.0.1:' + (bridge.port || 8787);
  vi.stubGlobal('WebSocket', clientClass(bridge));
  const writer = connect();
  await writer.connect();
  await expect(connect(true).connect()).rejects.toThrow(/observer/);
  await writer.disconnect();
  await writer.connect();
  const rx = vi.fn(),
    errors = vi.fn();
  writer.onChunk(rx);
  writer.onRecoverableError(errors);
  emitters[0]!(Uint8Array.of(12));
  emitters[1]!(new Uint8Array(65536));
  emitters[1]!(Uint8Array.of(70));
  await vi.waitFor(() => expect(writer.state).toBe('fault'));
  expect(rx).toHaveBeenCalledOnce();
  expect(rx.mock.calls[0]?.[0].bytes.length).toBe(65536);
  expect(errors.mock.calls[0]?.[0].message).toContain('FLOW_CREDIT');
  await writer.disconnect();
});
