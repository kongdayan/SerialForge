import type { SessionRuntime } from '../../core/session/SessionRuntime';
import { WebSerialTransport } from '../../core/transport/serial/WebSerialTransport';
import type { TransportConnectOptions } from '../../core/transport/types';
import { firmwareMd5 } from './md5';

export type FlashState = 'Monitoring' | 'Quiescing' | 'Released' | 'Flashing' | 'Restoring' | 'Recovery';
export type Firmware = { name: string; offset: number; data: Uint8Array };
export const chips: Record<string, number> = {
  ESP32: 0,
  'ESP32-S2': 2,
  'ESP32-S3': 9,
  'ESP32-C2': 12,
  'ESP32-C3': 5,
  'ESP32-C6': 13,
  'ESP32-H2': 16,
  'ESP32-P4': 18,
  'ESP32-C5': 23,
  'ESP32-C61': 20,
};
export function validateFirmware(files: Firmware[], target: string, capacity = 16 * 1024 ** 2) {
  if (!files.length || !Object.hasOwn(chips, target)) throw Error('请指定固件和芯片');
  let end = 0;
  for (const { name, offset, data } of [...files].sort((a, b) => a.offset - b.offset)) {
    if (!/\.bin$/i.test(name) || !data.length) throw Error('需要非空 .bin 文件');
    if (!Number.isSafeInteger(offset) || offset < 0 || offset % 4096) throw Error('偏移需按 4 KiB 对齐');
    if (offset < end) throw Error('固件地址重叠');
    end = offset + data.length;
    if (!Number.isFinite(capacity) || end > capacity) throw Error('固件超出 Flash 容量或容量未知');
    if (data[0] === 0xe9 && (data.length < 24 || (data[12]! | (data[13]! << 8)) !== chips[target]))
      throw Error('固件镜像与目标芯片不匹配');
  }
}
export interface Bootloader {
  detect(): Promise<{ chip: string; capacity: number }>;
  write(files: Firmware[], progress: (n: number) => void): Promise<void>;
  close(): Promise<void>;
}
export const loadEspTool = () => import('esptool-js');
async function nativeLoader(port: SerialPort): Promise<Bootloader> {
  const { Transport, ESPLoader } = await loadEspTool();
  const transport = new Transport(port);
  const loader = new ESPLoader({ transport, baudrate: 921600, romBaudrate: 115200 });
  return {
    async detect() {
      await loader.main();
      return { chip: loader.chip.CHIP_NAME, capacity: (await loader.getFlashSize()) * 1024 };
    },
    async write(files, progress) {
      await loader.writeFlash({
        fileArray: files.map((f) => ({ address: f.offset, data: loader.ui8ToBstr(f.data) })),
        flashSize: 'keep',
        flashMode: 'keep',
        flashFreq: 'keep',
        compress: true,
        eraseAll: false,
        calculateMD5Hash: firmwareMd5,
        reportProgress: (i, written, total) => progress((i + written / total) / files.length),
      });
      await loader.after('hard_reset');
    },
    async close() {
      if (port.readable || port.writable) await transport.disconnect();
    },
  };
}
const simulator: Bootloader = {
  async detect() {
    return { chip: 'ESP32-S3', capacity: 8 * 1024 ** 2 };
  },
  async write(files, progress) {
    for (const [index, file] of files.entries()) {
      const expected = firmwareMd5(file.data);
      const device = new Uint8Array(file.data.length);
      const size = Math.ceil(device.length / 12);
      for (let i = 0; i < device.length; i += size) {
        await new Promise((r) => setTimeout(r, 45));
        device.set(file.data.subarray(i, i + size), i);
        progress((index + Math.min(1, (i + size) / device.length)) / files.length);
      }
      if (firmwareMd5(device) !== expected) throw Error('MD5 校验失败');
    }
  },
  async close() {},
};
export class FlashController {
  state: FlashState = 'Monitoring';
  progress = 0;
  detected = '';
  verified = false;
  private aborter?: AbortController;
  private port: SerialPort | null = null;
  private options: TransportConnectOptions = {};
  private profile;
  private loader?: Bootloader;
  constructor(
    private runtime: SessionRuntime,
    private changed: (s: FlashState) => void = () => {},
    private createLoader = nativeLoader,
  ) {
    this.profile = runtime.profile;
  }
  private enter(state: FlashState) {
    this.state = state;
    this.runtime.timeline('flash', '[Firmware Flash] ' + state);
    this.changed(state);
  }
  abort() {
    this.aborter?.abort(Error('用户中止烧录'));
  }
  async start(files: Firmware[], target: string) {
    const r = this.runtime,
      t = r.transport;
    if (
      this.state !== 'Monitoring' ||
      r.state !== 'connected' ||
      r.flashing ||
      !['simulator', 'web-serial'].includes(t.kind)
    )
      throw Error('请连接 Web Serial 或仿真器');
    validateFirmware(files, target);
    this.options = t instanceof WebSerialTransport ? { ...t.openOptions } : {};
    this.profile = r.profile;
    this.aborter = new AbortController();
    const { signal } = this.aborter;
    this.verified = false;
    this.progress = 0;
    this.detected = '';
    this.enter('Quiescing');
    try {
      this.port = await r.quiesceForFlash();
      this.enter('Released');
      if (t.kind === 'web-serial' && !this.port) throw Error('未获得独占串口');
      signal.throwIfAborted();
      this.loader = this.port ? await this.createLoader(this.port) : simulator;
      this.enter('Flashing');
      const { chip, capacity } = await this.loader.detect();
      this.detected = chip;
      if (chip !== target) throw Error('检测到 ' + chip + '，目标芯片不匹配');
      validateFirmware(files, target, capacity);
      signal.throwIfAborted();
      await this.loader.write(files, (n) => {
        signal.throwIfAborted();
        this.progress = Math.min(1, n);
        this.changed(this.state);
        signal.throwIfAborted();
      });
      signal.throwIfAborted();
      this.verified = true;
      r.timeline('flash', '[Firmware Flash] ' + chip + ' MD5 PASS');
    } catch (e) {
      this.enter('Recovery');
      r.timeline('flash', '[Firmware Flash] ' + String(e));
      if (!r.flashing) this.enter('Monitoring');
      throw e;
    } finally {
      if (r.flashing) await this.restore();
    }
  }
  async restore() {
    if (!this.runtime.flashing || !['Recovery', 'Flashing'].includes(this.state)) throw Error('无法恢复');
    this.enter('Restoring');
    try {
      await this.loader?.close();
      this.loader = undefined;
      this.runtime.configure(this.profile);
      await this.runtime.restoreMonitoring(this.options, this.port);
      this.port = null;
      this.enter('Monitoring');
    } catch (e) {
      this.enter('Recovery');
      throw Error('请检查设备连接后恢复监控 · ' + String(e));
    }
  }
}
