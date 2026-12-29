// @vitest-environment node
import { it, expect, vi, afterEach } from 'vitest';
import { SessionRuntime } from '../../src/core/session/SessionRuntime';
import { SmartScaleSimulatorTransport } from '../../src/core/transport/simulator/SmartScaleSimulatorTransport';
import { WebSerialTransport } from '../../src/core/transport/serial/WebSerialTransport';
import { BoundedStreamDemuxer } from '../../src/core/protocol/demux/BoundedStreamDemuxer';
import { encodeImprov, encodeRpc } from '../../src/features/esp/ImprovCodec';
import { FlashController, validateFirmware, type FlashState } from '../../src/features/esp/FlashController';
import { firmwareMd5 } from '../../src/features/esp/md5';
import { WeightCalibration } from '../../src/features/calibration/WeightCalibration';
import { QcRunner, exportQc, standardQc } from '../../src/features/automation/QcRunner';
import { ImprovBleService, improvServiceUuid } from '../../src/features/esp/ImprovBleService';
import { sum8 } from '../../src/core/protocol/checksum/crc';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it('demuxes fragmented Improv inside plain log lines, including partial magic prefixes', () => {
  const demux = new BoundedStreamDemuxer();
  const callback = vi.fn();
  demux.onImprov = callback;
  const text = new TextEncoder();
  const data = Uint8Array.of(
    ...text.encode('IMPROX I'),
    ...encodeImprov(4, encodeRpc(3, ['设备'])),
    10,
    ...text.encode('OK\r\n'),
  );
  const lines = Array.from(data, (b) => demux.push(Uint8Array.of(b))).flat();
  expect(lines.map((l) => l.text)).toEqual(['IMPROX IOK']);
  expect(callback).toHaveBeenCalledWith({ type: 4, payload: encodeRpc(3, ['设备']) });
});
it('provisions via the TX scheduler, counts bad checksums and keeps binary and credentials out of log and disk', async () => {
  class Simulator extends SmartScaleSimulatorTransport {
    corrupt() {
      const bytes = encodeImprov(1, Uint8Array.of(2));
      bytes[10]! ^= 1;
      this.receive(bytes);
    }
  }
  const t = new Simulator(),
    r = new SessionRuntime(t, undefined, 0);
  await r.connect();
  try {
    r.recorder.start(r.profile);
    t.corrupt();
    expect(r.metrics.crcErrors).toBe(1);
    await r.improv.request(2);
    expect(r.improv.state).toBe(2);
    expect((await r.improv.request(3))[0]?.[2]).toBe('ESP32-S3');
    const aps = await r.improv.request(4);
    expect(aps).toHaveLength(3);
    expect(+aps[0]![1]!).toBeLessThan(0);
    expect(await r.improv.request(1, [aps[0]![0]!, 'secret-12345'])).toEqual([['http://192.168.31.104/']]);
    expect(r.improv.state).toBe(4);
    const log = r.logs.view();
    for (let i = 0; i < log.length; i++) expect(log.at(i)?.text).not.toMatch(/IMPROV|secret-12345|\x00/);
    for (const b of r.recorder.memory.segments.flat())
      expect(new TextDecoder().decode(b)).not.toContain('secret-12345');
  } finally {
    await r.disconnect();
  }
});
it('uses separate BLE state/error/RPC characteristics, chunks writes and reassembles result notifications', async () => {
  const writes: Uint8Array[] = [];
  class Characteristic extends EventTarget {
    properties = { write: true };
    value = new DataView(Uint8Array.of(2).buffer);
    async readValue() {
      return this.value;
    }
    async startNotifications() {}
    async writeValueWithResponse(bytes: Uint8Array) {
      writes.push(bytes);
    }
    notify(bytes: Uint8Array) {
      this.value = new DataView(bytes.slice().buffer);
      this.dispatchEvent(new Event('characteristicvaluechanged'));
    }
  }
  const chars = Array.from({ length: 5 }, () => new Characteristic());
  const service = { getCharacteristic: vi.fn(async (uuid: string) => chars[Number(uuid.at(-1))]) };
  const server = { getPrimaryService: vi.fn(async () => service), disconnect: vi.fn() };
  const device = Object.assign(new EventTarget(), { gatt: { connect: async () => server } });
  vi.stubGlobal('navigator', { bluetooth: { requestDevice: async () => device } });
  const ble = new ImprovBleService();
  await ble.connect();
  expect(server.getPrimaryService).toHaveBeenCalledWith(improvServiceUuid);
  expect(service.getCharacteristic).toHaveBeenCalledTimes(4);
  expect(ble.client.state).toBe(2);
  const promise = ble.client.request(1, ['lab', 'long-secret-1234567890']);
  await Promise.resolve();
  expect(writes.map((b) => b.length)).toEqual([20, 10]);
  const data = encodeRpc(1, ['http://192.168.1.1/']);
  chars[4]!.notify(data.slice(0, 15));
  chars[4]!.notify(Uint8Array.of(...data.slice(15), ...sum8(data)));
  expect(await promise).toEqual([['http://192.168.1.1/']]);
  ble.close();
  expect(server.disconnect).toHaveBeenCalled();
});
const image = { name: 'firmware.bin', offset: 0x10000, data: Uint8Array.of(1, 2, 3) };
it('rejects bad images before handoff and checks byte-string MD5 against test vectors', () => {
  for (const f of [
    { offset: 1 },
    { offset: -4096 },
    { name: 'bad.txt' },
    { data: new Uint8Array() },
    { data: Uint8Array.of(0xe9) },
  ])
    expect(() => validateFirmware([{ ...image, ...f }], 'ESP32-S3')).toThrow();
  expect(() => validateFirmware([image, image], 'ESP32-S3')).toThrow('重叠');
  expect(firmwareMd5('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
  expect(firmwareMd5(new Uint8Array(128))).toBe('f09f35a5637839458e462e6350ecbce4');
});
it.each(['ok', 'interrupted', 'reopen', 'mismatch'] as const)(
  'T11 hands the same closed port to the loader and restores monitoring after %s',
  async (scenario) => {
    let failOpen = false;
    const port = {
      readable: null as ReadableStream | null,
      writable: null as WritableStream | null,
      open: vi.fn(async (_options: SerialOptions) => {
        if (failOpen) throw Error('unplugged');
        port.readable = new ReadableStream();
        port.writable = new WritableStream();
      }),
      close: vi.fn(async () => {
        expect(port.readable?.locked).toBe(false);
        expect(port.writable?.locked).toBe(false);
      }),
    };
    const serial = new WebSerialTransport(port as unknown as SerialPort),
      r = new SessionRuntime(serial);
    await r.connect({ baudRate: 460800, dataBits: 7 });
    const before = r.sessionEpoch;
    const states: FlashState[] = [];
    const close = vi.fn(async () => {
      failOpen = scenario === 'reopen';
    });
    const write = vi.fn(async () => {
      expect(r.state).toBe('closing');
      await expect(r.command('weight.value', 'get')).rejects.toThrow('独占');
      if (scenario === 'interrupted') throw Error('cable removed');
    });
    const controller = new FlashController(
      r,
      (s) => states.push(s),
      async (handle) => {
        expect(handle).toBe(port);
        expect(port.close).toHaveBeenCalledTimes(1);
        return {
          detect: async () => ({ chip: scenario === 'mismatch' ? 'ESP32' : 'ESP32-S3', capacity: 2 ** 20 }),
          write,
          close,
        };
      },
    );
    const result = controller.start([image], 'ESP32-S3');
    if (scenario === 'ok') await result;
    else {
      await expect(result).rejects.toThrow();
      expect(states).toContain('Recovery');
      if (scenario === 'reopen') {
        expect(controller.state).toBe('Recovery');
        failOpen = false;
        await controller.restore();
      }
    }
    expect(states.slice(0, 3)).toEqual(['Quiescing', 'Released', 'Flashing']);
    expect(states.slice(-2)).toEqual(['Restoring', 'Monitoring']);
    expect(write).toHaveBeenCalledTimes(scenario === 'mismatch' ? 0 : 1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(r.sessionEpoch).toBeGreaterThan(before);
    expect(r.state).toBe('connected');
    expect(port.open.mock.calls.at(-1)![0]).toMatchObject({ baudRate: 460800, dataBits: 7 });
    expect(serial.state).toBe('connected');
    await r.disconnect();
  },
);
it('T11 simulates progress and abort, preserving polling and logging the handover', async () => {
  vi.useFakeTimers();
  const r = new SessionRuntime(new SmartScaleSimulatorTransport());
  await r.connect();
  try {
    r.setPolling(300, (id) => r.compile(id, 'get'));
    const flash = new FlashController(r);
    const done = flash.start([image], 'ESP32-S3');
    expect(r.polling).toBe(false);
    await vi.advanceTimersByTimeAsync(600);
    await done;
    expect(flash.verified).toBe(true);
    expect(flash.progress).toBe(1);
    const aborted = expect(flash.start([image], 'ESP32-S3')).rejects.toThrow('中止');
    await vi.advanceTimersByTimeAsync(50);
    flash.abort();
    await vi.advanceTimersByTimeAsync(100);
    await aborted;
    expect(r.polling).toBe(true);
    const log = r.logs.view('log');
    expect(log.at(log.length - 1)?.text).toContain('[Firmware Flash] Monitoring');
    expect(r.ring.length).toBeGreaterThan(0);
  } finally {
    await r.disconnect();
  }
});
it('tares, corrects an existing non-unit gain, verifies live error and detects a removed load', async () => {
  vi.useFakeTimers();
  const sim = new SmartScaleSimulatorTransport(),
    r = new SessionRuntime(sim, undefined, 0);
  await r.connect();
  try {
    await r.command('weight.scale', 'set', 1.5);
    const wizard = new WeightCalibration(r);
    await wizard.tare();
    sim.injectTestLoad(500);
    await vi.advanceTimersByTimeAsync(2700);
    const fit = await wizard.calibrate(500);
    expect(fit.scale).toBeCloseTo(1, 2);
    await vi.advanceTimersByTimeAsync(100);
    expect((await wizard.verify(500)).status).toBe('PASS');
    sim.injectTestLoad(-500);
    await vi.advanceTimersByTimeAsync(2700);
    expect((await wizard.verify(500)).status).toBe('RETRY');
  } finally {
    await r.disconnect();
  }
});
it('runs all six declarative kinds, rejects unsafe suites before TX and exports pass/fail reports', async () => {
  const r = new SessionRuntime(new SmartScaleSimulatorTransport(), undefined, 0);
  await r.connect();
  try {
    const qc = new QcRunner(r),
      spy = vi.spyOn(r.transport, 'write');
    await expect(
      qc.run([
        { kind: 'send', text: 'AT' },
        { kind: 'eval', text: 'x' },
      ]),
    ).rejects.toThrow();
    await expect(qc.run([{ kind: 'repeat', count: 101, steps: standardQc }])).rejects.toThrow();
    expect(spy).not.toHaveBeenCalled();
    const pass = await qc.run(standardQc);
    expect(pass.rows).toHaveLength(6);
    expect(pass.status).toBe('PASS');
    const fail = await qc.run([
      {
        kind: 'repeat',
        count: 2,
        steps: [
          { kind: 'send', text: 'AT' },
          { kind: 'expect', text: 'OK' },
          { kind: 'delay', ms: 1 },
        ],
      },
      { kind: 'read', id: 'weight.scale' },
      { kind: 'assert', id: 'weight.scale', op: 'gt', value: 5 },
    ]);
    expect(fail.status).toBe('FAIL');
    expect(fail.rows.at(-1)?.step).toBe('assert weight.scale');
    for (const report of [pass, fail])
      for (const format of ['md', 'json', 'csv'] as const)
        expect(exportQc(report, format)).toContain(report.status);
  } finally {
    await r.disconnect();
  }
});
