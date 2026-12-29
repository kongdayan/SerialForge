// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { WebUsbSerialTransport } from '../../src/core/transport/usb/WebUsbSerialTransport';
import { resolveUsbDescriptor } from '../../src/core/transport/usb/usbDescriptor';
import { WebSerialTransport } from '../../src/core/transport/serial/WebSerialTransport';

afterEach(() => vi.unstubAllGlobals());

function board(vendorId = 0x10c4, productId = 0xea60, cdc = false) {
  const endpoints = [
    { type: 'interrupt', direction: 'in', endpointNumber: 1, packetSize: 8 },
    { type: 'bulk', direction: 'out', endpointNumber: 5, packetSize: 32 },
    { type: 'bulk', direction: 'in', endpointNumber: 7, packetSize: 64 },
  ];
  const interfaces = [
    { interfaceNumber: 2, alternates: [{ alternateSetting: 0, interfaceClass: 3, endpoints: [] }] },
    {
      interfaceNumber: 6,
      alternates: [
        { alternateSetting: 0, interfaceClass: 0xff, endpoints: [] },
        { alternateSetting: 2, interfaceClass: cdc ? 10 : 255, endpoints },
      ],
    },
  ];
  if (cdc)
    interfaces.push({
      interfaceNumber: 5,
      alternates: [{ alternateSetting: 0, interfaceClass: 2, endpoints: [] }],
    });
  const controlTransferOut = vi.fn(async (_: USBControlTransferParameters, data?: Uint8Array) => ({
    status: 'ok',
    bytesWritten: data?.length ?? 0,
  }));
  const transferIn = vi.fn(() => new Promise<{ status: string; data: DataView }>(() => {}));
  const mock = {
    vendorId,
    productId,
    configuration: { interfaces },
    open: vi.fn(),
    close: vi.fn(),
    claimInterface: vi.fn(),
    releaseInterface: vi.fn(),
    selectAlternateInterface: vi.fn(),
    transferOut: vi.fn(async (_: number, bytes: Uint8Array) => ({
      status: 'ok',
      bytesWritten: bytes.length,
    })),
    controlTransferOut,
    transferIn,
  };
  const device = mock as unknown as USBDevice;
  const transport = new WebUsbSerialTransport(device);
  return { mock, transport, device, controls: controlTransferOut.mock.calls };
}

it('pairs CDC control and data across alternates and sends 7-byte LE coding and cumulative DTR/RTS', async () => {
  const { device, mock, transport, controls } = board(123, 456, true);
  expect(resolveUsbDescriptor(device)).toMatchObject({
    inEndpoint: 7,
    outEndpoint: 5,
    inPacketSize: 64,
    outPacketSize: 32,
  });
  await transport.connect({ dataBits: 7, stopBits: 2, parity: 'even', baudRate: 115200 });
  expect(transport.driver?.tier).toBe('official');
  expect(mock.claimInterface.mock.calls).toEqual([[5], [6]]);
  expect(mock.selectAlternateInterface).toHaveBeenCalledWith(6, 2);
  expect(mock.transferIn).toHaveBeenCalledWith(7, 512);
  expect(controls[0]?.[0]).toEqual({
    request: 32,
    index: 5,
    value: 0,
    requestType: 'class',
    recipient: 'interface',
  });
  expect(controls[0]?.[1]).toEqual(Uint8Array.of(0, 194, 1, 0, 2, 2, 7));
  await transport.setSignals({ dtr: true });
  await transport.setSignals({ rts: true });
  expect(controls.at(-1)?.[0]).toMatchObject({ request: 34, value: 3, index: 5 });
  await transport.write(Uint8Array.of(3, 0, 4));
  expect(mock.transferOut).toHaveBeenCalledWith(5, Uint8Array.of(3, 0, 4));
  await transport.disconnect();
  expect(mock.releaseInterface.mock.calls).toEqual([[6], [5]]);
  expect(mock.close).toHaveBeenCalledOnce();
});

it('configures CP210x vendor interface framing and masked modem state', async () => {
  const { transport, controls } = board();
  await transport.connect({ baudRate: 9600, parity: 'odd', stopBits: 2 });
  await transport.setSignals({ dtr: true });
  expect(transport.driver?.tier).toBe('verified');
  expect(controls.map(([p]) => [p.request, p.value, p.index])).toEqual([
    [0, 1, 6],
    [30, 0, 6],
    [3, 0x812, 6],
    [7, 0x300, 6],
    [7, 0x301, 6],
  ]);
  expect(controls[1]?.[1]).toEqual(Uint8Array.of(128, 37, 0, 0));
  await transport.disconnect();
});

it.each([0x7523, 0x5523, 0x55d3])(
  'programs CH34x %i prescaler, registers, framing and inverted handshake',
  async (pid) => {
    const { transport, controls } = board(0x1a86, pid);
    await transport.connect();
    await transport.setSignals({ rts: true });
    expect(transport.driver?.tier).toBe('verified');
    expect(controls.map(([p]) => [p.request, p.value, p.index])).toEqual([
      [0xa1, 0, 0],
      [0x9a, 0x1312, 0xcc83],
      [0x9a, 0x0f2c, 0],
      [0x9a, 0x2518, 0xc3],
      [0xa4, 255, 0],
      [0xa4, 191, 0],
    ]);
    await transport.disconnect();
  },
);

it('strips every FTDI packet header within a 192-byte offset transfer, including short final packets', async () => {
  const { mock, transport, controls } = board(0x403, 0x6001);
  const buffer = Uint8Array.from({ length: 200 }, (_, i) => i);
  mock.transferIn
    .mockResolvedValueOnce({ status: 'ok', data: new DataView(buffer.buffer, 4, 192) })
    .mockResolvedValueOnce({ status: 'ok', data: new DataView(buffer.buffer, 0, 68) });
  const received: Uint8Array[] = [];
  transport.onChunk((c) => received.push(c.bytes));
  await transport.connect({ baudRate: 9600 });
  await vi.waitFor(() => expect(received.length).toBe(2));
  expect(transport.driver?.tier).toBe('experimental');
  expect(controls.map(([p]) => [p.request, p.value])).toEqual([
    [0, 0],
    [3, 0x4138],
    [4, 8],
    [1, 0x300],
  ]);
  expect(received[0]).toEqual(buffer.slice(4, 196).filter((_, i) => i % 64 >= 2));
  expect(received[1]).toEqual(buffer.slice(0, 68).filter((_, i) => i % 64 >= 2));
  await transport.disconnect();
});

it('releases partial claims on failure and ignores a late read after reconnect', async () => {
  const { mock, transport } = board(1, 2, true);
  mock.claimInterface.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('busy'));
  await expect(transport.connect()).rejects.toThrow(/Web Serial/);
  expect(mock.releaseInterface).toHaveBeenCalledWith(5);
  expect(mock.close).toHaveBeenCalledOnce();
  let late!: (data: { status: string; data: DataView }) => void;
  mock.transferIn.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        late = resolve;
      }),
  );
  const rx = vi.fn();
  transport.onChunk(rx);
  await transport.connect();
  await transport.disconnect();
  await transport.connect();
  late({ status: 'ok', data: new DataView(new ArrayBuffer(12)) });
  await Promise.resolve();
  expect(rx).not.toHaveBeenCalled();
  await transport.disconnect();
});

it('requires chooser confirmation when a second identical USB board appears', async () => {
  const a = board(),
    b = board();
  const devices = [a.device];
  const requestDevice = vi.fn(async () => b.device);
  vi.stubGlobal('navigator', { usb: { getDevices: async () => devices, requestDevice } });
  await a.transport.connect();
  await a.transport.disconnect();
  devices.push(b.device);
  await a.transport.connect();
  await a.transport.write(Uint8Array.of(8));
  expect(requestDevice).toHaveBeenCalledOnce();
  expect(b.mock.transferOut).toHaveBeenCalledOnce();
  expect(a.mock.transferOut).not.toHaveBeenCalled();
  await a.transport.disconnect();
});

it('never reopens an ambiguous cached serial board after chooser cancellation', async () => {
  const getInfo = () => ({ usbVendorId: 0x10c4, usbProductId: 0xea60 });
  const a = {
    getInfo,
    open: vi.fn(),
    readable: new ReadableStream(),
    writable: new WritableStream(),
    close: vi.fn(),
  };
  const ports = [a];
  const requestPort = vi.fn(async () => {
    throw Error('cancelled');
  });
  vi.stubGlobal('navigator', { serial: { getPorts: async () => ports, requestPort } });
  const serial = new WebSerialTransport(a as unknown as SerialPort);
  await serial.connect();
  await serial.disconnect();
  ports.push({ ...a });
  await expect(serial.connect()).rejects.toThrow(/cancelled/);
  expect(requestPort).toHaveBeenCalledOnce();
  expect(a.open).toHaveBeenCalledOnce();
  await expect(serial.write(Uint8Array.of(1))).rejects.toThrow();
});
