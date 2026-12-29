// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import {
  WebBluetoothTransport,
  bleProfiles,
  normalizeUuid,
  type BleOptions,
} from '../../src/core/transport/ble/WebBluetoothTransport';

afterEach(() => vi.unstubAllGlobals());
function setup(options: Partial<BleOptions> = {}, withoutResponse = true) {
  let busy = false;
  const send = vi.fn(async (_: Uint8Array) => {
    if (busy) throw Error('parallel writes');
    busy = true;
    await Promise.resolve();
    busy = false;
  });
  const characteristic = Object.assign(new EventTarget(), {
    value: new DataView(new ArrayBuffer(0)),
    startNotifications: vi.fn(),
    properties: { writeWithoutResponse: withoutResponse, write: true },
    writeValueWithoutResponse: withoutResponse ? send : vi.fn(),
    writeValueWithResponse: withoutResponse ? vi.fn() : send,
  });
  const getCharacteristic = vi.fn(async (_: string) => characteristic);
  const getPrimaryService = vi.fn(async (_: string) => ({ getCharacteristic }));
  const device = Object.assign(new EventTarget(), {
    gatt: { connect: async () => ({ connected: true, getPrimaryService }), disconnect: vi.fn() },
  });
  const requestDevice = vi.fn(async () => device);
  vi.stubGlobal('navigator', { bluetooth: { requestDevice } });
  return {
    ble: new WebBluetoothTransport(options),
    send,
    characteristic,
    device,
    getCharacteristic,
    getPrimaryService,
    requestDevice,
  };
}

it.each(['nus', 'hm10', 'microchip', 'custom'] as const)(
  'selects %s UUIDs and copies only the notification DataView',
  async (profile) => {
    const { ble, characteristic, device, getCharacteristic, getPrimaryService } = setup({
      profile,
      service: 'AbCd',
      tx: 'fee1',
      rx: 'fee2',
    });
    const ids =
      profile === 'custom'
        ? {
            service: '0000abcd-0000-1000-8000-00805f9b34fb',
            tx: normalizeUuid('fee1'),
            rx: normalizeUuid('fee2'),
          }
        : bleProfiles[profile];
    const rx = vi.fn();
    ble.onChunk(rx);
    await ble.connect({ sessionEpoch: 9 });
    expect(getPrimaryService).toHaveBeenCalledWith(ids.service);
    expect(getCharacteristic.mock.calls.map((c) => c[0])).toEqual([...new Set([ids.tx, ids.rx])]);
    const bytes = Uint8Array.of(0, 1, 2, 3, 4);
    characteristic.value = new DataView(bytes.buffer, 1, 3);
    characteristic.dispatchEvent(new Event('characteristicvaluechanged'));
    bytes.fill(42);
    expect(rx).toHaveBeenCalledWith(
      expect.objectContaining({ bytes: Uint8Array.of(1, 2, 3), sessionEpoch: 9 }),
    );
    device.dispatchEvent(new Event('gattserverdisconnected'));
    expect(ble.state).toBe('fault');
    await expect(ble.write(bytes)).rejects.toThrow();
    await ble.disconnect();
    characteristic.dispatchEvent(new Event('characteristicvaluechanged'));
    expect(rx).toHaveBeenCalledTimes(1);
  },
);

it.each([true, false])(
  'serializes concurrent writes with conservative chunking, no-response=%s',
  async (noResponse) => {
    const { ble, send, characteristic } = setup({}, noResponse);
    await ble.connect();
    expect(ble.capabilities).toMatchObject({
      configuredChunkBytes: 20,
      verifiedChunkBytes: null,
      negotiatedMtu: null,
    });
    await Promise.all([ble.write(new Uint8Array(41).fill(1)), ble.write(new Uint8Array(25).fill(2))]);
    expect(send.mock.calls.map(([b]) => [b.length, b[0]])).toEqual([
      [20, 1],
      [20, 1],
      [1, 1],
      [20, 2],
      [5, 2],
    ]);
    expect(
      noResponse ? characteristic.writeValueWithResponse : characteristic.writeValueWithoutResponse,
    ).not.toHaveBeenCalled();
    await ble.disconnect();
  },
);

it('downgrades future writes after partial transmission without ever replaying the failed frame', async () => {
  const { ble, send } = setup({ configuredChunkBytes: 64 });
  send.mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('MTU'));
  await ble.connect();
  await expect(ble.write(new Uint8Array(140))).rejects.toThrow(/20 B.*未自动重发/);
  expect(ble.capabilities.configuredChunkBytes).toBe(20);
  await ble.write(new Uint8Array(22).fill(7));
  expect(send.mock.calls.map(([b]) => [b.length, b[0]])).toEqual([
    [64, 0],
    [64, 0],
    [20, 7],
    [2, 7],
  ]);
  await ble.disconnect();
});

it('rejects malformed custom UUIDs before opening the chooser', async () => {
  const { ble, requestDevice } = setup({ profile: 'custom', service: 'gggg' });
  await expect(ble.connect()).rejects.toThrow(/UUID/);
  expect(requestDevice).not.toHaveBeenCalled();
});
