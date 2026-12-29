import { afterEach, expect, it, vi } from 'vitest';
import { TransportBase, type TransportConnectOptions } from '../../src/core/transport/types';
import { SessionRuntime } from '../../src/core/session/SessionRuntime';
import { TransparentBridge } from '../../src/core/session/TransparentBridge';
import {
  addSession,
  autoPoll,
  configure,
  sessionAt,
  switchSession,
  useBench,
} from '../../src/stores/workbench';

class Port extends TransportBase {
  id = 'test';
  kind = 'web-serial' as const;
  label = 'test';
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
  emit(bytes: Uint8Array) {
    this.receive(bytes);
  }
}
const active: SessionRuntime[] = [];
async function pair() {
  const a = new Port(),
    b = new Port();
  const left = new SessionRuntime(a, undefined, 0),
    right = new SessionRuntime(b, undefined, 0);
  active.push(left, right);
  await Promise.all([left.connect(), right.connect()]);
  return { left, right, a, b };
}
afterEach(async () => {
  await Promise.all(active.splice(0).map((s) => s.disconnect()));
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('streams simultaneously with independent logs, metrics, rings, polling dialect, drafts and settings', async () => {
  vi.useFakeTimers();
  const first = useBench.getState();
  const write = vi.spyOn(first.runtime.transport, 'write');
  await first.runtime.connect();
  active.push(first.runtime);
  configure({ manual: 'private', dialect: 'at' });
  autoPoll(250, true);
  addSession();
  const second = useBench.getState();
  await second.runtime.connect();
  active.push(second.runtime);
  configure({ dialect: 'ndjson' });
  second.slot.transports.simulator.injectTestLoad(500);
  await vi.advanceTimersByTimeAsync(1100);
  const [a, b] = active as [SessionRuntime, SessionRuntime];
  expect(a.transport).not.toBe(b.transport);
  expect(a.logs).not.toBe(b.logs);
  expect(a.metrics).not.toBe(b.metrics);
  expect(a.metrics.rxBytesPerSec).toBeGreaterThan(0);
  expect(b.metrics.rxBytesPerSec).toBeGreaterThan(0);
  expect(b.metrics.txBytesPerSec).toBe(0);
  expect(a.ring.total).toBe(110);
  expect(b.ring.total).toBe(110);
  expect(a.ring).not.toBe(b.ring);
  expect(b.ring.get(109, 0)).toBeGreaterThan(450);
  expect(Math.abs(a.ring.get(109, 0)!)).toBeLessThan(1);
  expect(new TextDecoder().decode(write.mock.calls[0]?.[0])).toMatch(/^AT\+/);
  const logs = (runtime: SessionRuntime) =>
    Array.from({ length: runtime.logs.view().length }, (_, i) => runtime.logs.view().at(i)?.text).join(' ');
  expect(logs(b)).toContain('Load cell');
  expect(logs(a)).not.toContain('Load cell');
  expect(second.manual).toBe('');
  a.clearLogs();
  expect(b.logs.view().length).toBeGreaterThan(0);
  switchSession(0);
  expect(useBench.getState().manual).toBe('private');
  expect(sessionAt(1)?.runtime).toBe(b);
  addSession();
  addSession();
  addSession();
  expect(useBench.getState().count).toBe(4);
});

it('forwards unframed binary RX in both directions via TX scheduling and stops on disconnect', async () => {
  const { left, right, a, b } = await pair();
  const bridge = new TransparentBridge();
  expect(() => bridge.start(left, left)).toThrow();
  bridge.start(left, right);
  const bytes = Uint8Array.of(0, 255, 12, 50);
  a.emit(bytes);
  bytes.fill(42);
  b.emit(Uint8Array.of(33, 42));
  expect(b.write.mock.calls[0]?.[0]).toEqual(Uint8Array.of(0, 255, 12, 50));
  expect(a.write.mock.calls[0]?.[0]).toEqual(Uint8Array.of(33, 42));
  expect(left.logs.view().at(left.logs.view().length - 1)?.direction).toBe('tx');
  await right.disconnect();
  expect(bridge.state).toBe('paused');
  a.emit(bytes);
  expect(b.write).toHaveBeenCalledTimes(1);
});

it('trips at the bounded queue and cancels queued forwards before they can escape', async () => {
  const { left, right, a, b } = await pair();
  const bridge = new TransparentBridge(2);
  let finish!: () => void;
  b.write.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  bridge.start(left, right);
  for (let i = 0; i < 6; i++) a.emit(Uint8Array.of(i));
  expect(bridge.state).toBe('paused');
  expect(bridge.diagnostic).toMatch(/背压/);
  finish();
  await vi.waitFor(() => expect(right.metrics.txQueueDepth).toBe(0));
  expect(b.write).toHaveBeenCalledTimes(1);
});

it('pauses on a write failure and detects repeating echo loops', async () => {
  const { left, right, a, b } = await pair();
  const bridge = new TransparentBridge();
  b.write.mockRejectedValueOnce(Error('unplugged'));
  bridge.start(left, right);
  a.emit(Uint8Array.of(1));
  a.emit(Uint8Array.of(2));
  await vi.waitFor(() => expect(bridge.diagnostic).toContain('unplugged'));
  expect(b.write).toHaveBeenCalledTimes(1);
  bridge.start(left, right);
  a.write.mockImplementation(async (bytes) => a.emit(bytes));
  b.write.mockImplementation(async (bytes) => b.emit(bytes));
  a.emit(Uint8Array.of(33));
  await vi.waitFor(() => expect(bridge.diagnostic).toMatch(/回环/));
  expect(b.write.mock.calls.length).toBeLessThan(10);
});
