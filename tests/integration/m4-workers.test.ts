// @vitest-environment node
import { it, expect, afterEach, vi } from 'vitest';
import { PipelineBridge } from '../../src/workers/PipelineBridge';
import { SessionRecorder } from '../../src/core/recording/SessionRecorder';
import { genericSerialProfile } from '../../src/profiles/builtin/genericSerialProfile';
import { recoverSegmentedCapture } from '../../src/core/recording/SegmentedCapture';

const { WorkerStub } = vi.hoisted(() => {
  class WorkerStub {
    static current: WorkerStub;
    constructor() {
      WorkerStub.current = this;
    }
    postMessage = vi.fn();
    terminate = vi.fn();
    onmessage?: (message: { data: unknown }) => void;
  }
  return { WorkerStub };
});
vi.mock('../../src/workers/pipeline.worker?worker&inline', () => ({ default: WorkerStub }));
vi.mock('../../src/workers/recording.worker?worker&inline', () => ({ default: WorkerStub }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
function setup() {
  vi.stubGlobal('Worker', WorkerStub);
  const worker = {
    onmessage: undefined as ((message: { data: unknown }) => void) | undefined,
    postMessage: vi.fn((data: unknown) => WorkerStub.current.onmessage?.({ data })),
  };
  vi.stubGlobal('self', worker);
  return worker;
}
it.each([false, true])('T08 integrates pipeline worker and bridge, isolated=%s', async (isolated) => {
  const worker = setup();
  vi.stubGlobal('crossOriginIsolated', isolated);
  await import('../../src/workers/pipeline.worker');
  const accept = vi.fn(),
    lost = vi.fn();
  const bridge = new PipelineBridge(1, accept, lost);
  expect(bridge.usingSharedMemory).toBe(isolated);
  const messages = WorkerStub.current.postMessage;
  const data = new Uint8Array(new Float32Array([42, Infinity]).buffer);
  bridge.push(data.slice(0, 5), 1);
  bridge.push(data.slice(5), 2);
  expect(bridge.queuedBytes).toBe(8);
  expect(messages.mock.calls.at(-1)?.length).toBe(isolated ? 1 : 2);
  if (isolated) expect(messages.mock.calls[0]![0].buffer).toBeInstanceOf(SharedArrayBuffer);
  for (const [msg] of messages.mock.calls) worker.onmessage!({ data: msg });
  expect(bridge.queuedBytes).toBe(0);
  expect(accept.mock.calls.at(-1)?.[0].values[0]).toBe(42);
  expect(lost).not.toHaveBeenCalled();
  bridge.close();
});
it('T16 writes only redacted packets through the actual worker queue and closes all OPFS handles', async () => {
  const worker = setup();
  const disk = new Map<string, number[]>(),
    close = vi.fn();
  const dir = {
    async getDirectoryHandle() {
      return dir;
    },
    async getFileHandle(name: string) {
      const file: number[] = [];
      disk.set(name, file);
      return {
        async createSyncAccessHandle() {
          return {
            write(bytes: Uint8Array, { at }: { at: number }) {
              bytes.forEach((v, i) => (file[at + i] = v));
              return bytes.length;
            },
            flush: vi.fn(),
            close,
          };
        },
      };
    },
  };
  vi.stubGlobal('navigator', { storage: { getDirectory: async () => dir } });
  await import('../../src/workers/recording.worker');
  const recorder = new SessionRecorder();
  recorder.start(genericSerialProfile);
  const stub = WorkerStub.current;
  const packet = { timestampUs: 123, bytes: new TextEncoder().encode('password=never-store') };
  recorder.record({ ...packet, direction: 'event' }, 'event');
  recorder.record({ ...packet, direction: 'tx' });
  expect(recorder.backlogBytes).toBeGreaterThan(0);
  recorder.stop();
  for (const [data] of stub.postMessage.mock.calls) {
    if (data.bytes) expect(new TextDecoder().decode(data.bytes)).not.toContain('never-store');
    worker.onmessage!({ data });
  }
  await vi.waitFor(() => expect(stub.terminate).toHaveBeenCalled());
  expect(recorder.backlogBytes).toBe(0);
  expect(recorder.warning).toBe('');
  expect(close).toHaveBeenCalledTimes(5);
  for (const bytes of disk.values())
    expect(new TextDecoder().decode(Uint8Array.from(bytes))).not.toContain('never-store');
  expect(recoverSegmentedCapture(Uint8Array.from(disk.get('000001.bin')!)).map((r) => r.recordType)).toEqual([
    'event',
    'tx',
  ]);
});
it('falls back to memory when sync access is refused and seals the queue before exhausting quota', () => {
  setup();
  vi.stubGlobal('navigator', { storage: { getDirectory: vi.fn() } });
  const recorder = new SessionRecorder();
  const packet = { timestampUs: 123, direction: 'rx' as const, bytes: Uint8Array.of(1) };
  recorder.start(genericSerialProfile);
  recorder.record(packet);
  WorkerStub.current.onmessage!({ data: { error: 'denied' } });
  expect(recorder.usingOPFS).toBe(false);
  expect(recorder.active).toBe(true);
  expect(recorder.capture?.packets).toHaveLength(1);
  recorder.stop();
  recorder.start(genericSerialProfile, 'redacted', 1024 ** 2 + 10);
  WorkerStub.current.onmessage!({ data: { ready: true } });
  recorder.record(packet);
  expect(recorder.active).toBe(false);
  expect(recorder.dropped).toBe(1);
  expect(WorkerStub.current.postMessage).toHaveBeenLastCalledWith({ stop: true });
});
