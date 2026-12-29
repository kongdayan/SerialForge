// @vitest-environment node
import { it, expect, vi } from 'vitest';
import { WebSerialTransport } from '../../src/core/transport/serial/WebSerialTransport';
import { SessionRuntime } from '../../src/core/session/SessionRuntime';
import { compileManual } from '../../src/core/protocol/template/ProtocolTemplateEngine';

function mockPort(byob = false) {
  const events: string[] = [];
  const port = {
    readable: null as ReadableStream<Uint8Array> | null,
    writable: null as WritableStream<Uint8Array> | null,
    open: vi.fn(async (options: SerialOptions) => {
      if (options.bufferSize === 1048576) throw Error('Driver limit');
      const cancel = () => {
        events.push('cancel');
      };
      port.readable = byob ? new ReadableStream({ type: 'bytes', cancel }) : new ReadableStream({ cancel });
      port.writable = new WritableStream({
        abort() {
          events.push('abort');
        },
        write(bytes) {
          events.push('write ' + bytes[0]);
        },
      });
    }),
    setSignals: vi.fn(async (_: SerialOutputSignals) => {}),
    close: vi.fn(async () => {
      expect(port.readable!.locked).toBe(false);
      expect(port.writable!.locked).toBe(false);
      events.push('close');
    }),
  };
  const serial = new WebSerialTransport(port as unknown as SerialPort);
  return { port, events, serial };
}
it.each([true, false])(
  'unblocks silent reads, releases both locks before close 100 times (BYOB %s)',
  async (byob) => {
    const { port, serial, events } = mockPort(byob);
    const runtime = new SessionRuntime(serial);
    for (let i = 0; i < 100; i++) {
      await runtime.connect({ dataBits: 7 });
      expect(port.open.mock.calls.at(-1)![0]).toMatchObject({ dataBits: 7, bufferSize: 65536 });
      expect(port.readable?.locked).toBe(true);
      await runtime.send(compileManual('AA 01', 'HEX', 'NONE'));
      const done = runtime.disconnect();
      expect(runtime.state).toBe('closing');
      expect(serial.state).toBe('closing');
      await done;
      expect(events.splice(0)).toEqual(['write 170', 'cancel', 'abort', 'close']);
      expect(serial.state).toBe('disconnected');
    }
  },
);
it('recycles detached BYOB buffers without mutating retained chunks', async () => {
  const { port, serial } = mockPort(true);
  const chunks: Uint8Array[] = [];
  serial.onChunk((c) => chunks.push(c.bytes));
  const open = port.open.getMockImplementation()!;
  port.open.mockImplementation(async (options) => {
    await open(options);
    let seq = 0;
    port.readable = new ReadableStream({
      type: 'bytes',
      pull(c) {
        if (seq === 20) return;
        const req = c.byobRequest!;
        expect(req.view!.byteLength).toBe(32768);
        new Uint8Array(req.view!.buffer)[0] = ++seq;
        req.respond(1);
      },
    });
  });
  await serial.connect();
  await vi.waitFor(() => expect(chunks).toHaveLength(20));
  await serial.disconnect();
  expect(chunks.map((c) => c[0])).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
});
it('guards hardware RTS and surfaces close faults without claiming success', async () => {
  const { port, serial } = mockPort();
  const runtime = new SessionRuntime(serial);
  await runtime.connect({ flowControl: 'hardware' });
  await expect(serial.reset('classic-esp32')).rejects.toThrow('RTS');
  await serial.setSignals({ brk: true, dtr: false });
  expect(port.setSignals).toHaveBeenCalledWith({ break: true, dataTerminalReady: false });
  port.close.mockRejectedValueOnce(Error('close fault'));
  await expect(runtime.disconnect()).rejects.toThrow('close fault');
  expect(runtime.state).toBe('fault');
  expect(serial.state).toBe('fault');
  expect(serial.closeDurationMs).toBeGreaterThanOrEqual(0);
  await runtime.disconnect();
  expect(runtime.state).toBe('disconnected');
});

it('lends a closed port and reattaches the same object, with ordered reset pulses', async () => {
  const { serial, port } = mockPort();
  await serial.connect();
  const handle = await serial.detachNativePort();
  expect(handle).toBe(port);
  await serial.reattachNativePort(handle!, { baudRate: 460800 });
  expect(port.open.mock.calls.at(-1)![0].baudRate).toBe(460800);
  await serial.reset('dtr-pulse');
  expect(port.setSignals.mock.calls).toEqual([[{ dataTerminalReady: true }], [{ dataTerminalReady: false }]]);
  await serial.disconnect();
});
