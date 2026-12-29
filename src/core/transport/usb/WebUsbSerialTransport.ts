import {
  serialDefaults,
  TransportBase,
  type ITransportAdapter,
  type TransportConnectOptions,
  type Signals,
} from '../types';
import { resolveUsbDescriptor } from './usbDescriptor';
import { CdcAcmDriver } from './drivers/CdcAcmDriver';
import { Cp210xDriver } from './drivers/Cp210xDriver';
import { Ch34xDriver } from './drivers/Ch34xDriver';
import { FtdiDriver } from './drivers/FtdiDriver';
import type { DriverContext, UsbDriver } from './drivers/UsbDriver';

export const usbDrivers = [CdcAcmDriver, Cp210xDriver, Ch34xDriver, FtdiDriver];
const owners = new WeakSet<USBDevice>();

export class WebUsbSerialTransport extends TransportBase implements ITransportAdapter {
  readonly id = 'usb';
  readonly kind = 'web-usb';
  label = 'WebUSB';
  readonly capabilities = {
    baudChangeMode: 'reopen',
    canControlSignals: true,
    canReadSignals: false,
    supportsRawBinary: true,
    configuredChunkBytes: null,
    verifiedChunkBytes: null,
    negotiatedMtu: null,
  } as const;
  filter: UsbDriver['id'] | 'auto' = 'auto';
  driver?: UsbDriver;
  private device?: USBDevice;
  private ctx?: DriverContext;
  private claimed: number[] = [];
  private dtr = false;
  private rts = false;
  private closing?: Promise<void>;

  constructor(private selected?: USBDevice) {
    super();
  }

  private async choose() {
    const usb = globalThis.navigator?.usb;
    if (this.selected) {
      const { vendorId, productId, serialNumber } = this.selected;
      const matches = (await usb?.getDevices?.())?.filter(
        (d) =>
          d.vendorId === vendorId &&
          d.productId === productId &&
          (!serialNumber || d.serialNumber === serialNumber),
      );
      if (!matches || (matches.length === 1 && matches[0] === this.selected)) return this.selected;
    }
    if (!usb?.requestDevice) throw Error('WebUSB 不可用或存在同型号设备，请手动选择设备');
    const filters =
      usbDrivers.find((d) => d.id === this.filter)?.filters ?? usbDrivers.flatMap((d) => d.filters);
    return usb.requestDevice({ filters });
  }

  async connect({ sessionEpoch = this.epoch + 1, ...settings }: TransportConnectOptions = {}) {
    if (this.state !== 'disconnected') throw Error('请先断开 USB');
    this.epoch = sessionEpoch;
    this.transition('connecting');
    try {
      const options = { ...serialDefaults, ...settings };
      if (!Number.isInteger(options.baudRate) || options.baudRate < 1 || options.baudRate > 12000000)
        throw Error('波特率应为 1–12000000');
      if (options.flowControl !== 'none') throw Error('WebUSB 不支持硬件流控');
      const device = await this.choose();
      if (device.opened || owners.has(device)) throw Error('USB 设备已被占用');
      owners.add(device);
      this.device = device;
      await device.open();
      if (!device.configuration) {
        const config = device.configurations[0];
        if (!config) throw Error('USB 设备无配置');
        await device.selectConfiguration(config.configurationValue);
      }
      const vendor = usbDrivers.find((d) =>
        d.filters.some(
          (f) =>
            f.vendorId === device.vendorId && (f.productId === undefined || f.productId === device.productId),
        ),
      );
      const mode = this.filter === 'cdc' ? 'cdc' : this.filter === 'auto' ? 'auto' : 'vendor';
      const ctx = { device, ...resolveUsbDescriptor(device, mode) };
      const driver = ctx.cdc ? CdcAcmDriver : vendor;
      if (!driver || (this.filter !== 'auto' && driver.id !== this.filter))
        throw Error('无匹配的 USB UART 驱动');
      this.driver = driver;
      this.ctx = ctx;
      this.label = 'WebUSB · ' + driver.label;
      for (const choice of [ctx.control, ctx.data]) {
        if (this.claimed.includes(choice.number)) continue;
        try {
          await device.claimInterface(choice.number);
        } catch {
          throw Error('无法独占 USB 接口，桌面系统驱动可能已占用，请优先使用 Web Serial');
        }
        this.claimed.push(choice.number);
        const active = device.configuration?.interfaces.find(
          (i) => i.interfaceNumber === choice.number,
        )?.alternate;
        if ((active?.alternateSetting ?? 0) !== choice.alternate)
          await device.selectAlternateInterface(choice.number, choice.alternate);
      }
      await driver.init(ctx, options);
      this.dtr = this.rts = false;
      await driver.signals(ctx, false, false);
      globalThis.navigator?.usb?.addEventListener?.('disconnect', this.unplug);
      this.transition('connected');
      void this.readLoop(ctx, driver);
    } catch (error) {
      await this.disconnect();
      throw error;
    }
  }
  private unplug = (event: USBConnectionEvent) => {
    if (event.device === this.device) this.fault(Error('USB 设备已拔出'));
  };
  private fault(error: unknown) {
    if (this.state !== 'connected') return;
    this.report(error);
    this.transition('fault');
  }
  private async readLoop(ctx: DriverContext, driver: UsbDriver) {
    try {
      while (this.ctx === ctx && this.state === 'connected') {
        const { status, data } = await ctx.device.transferIn(ctx.inEndpoint, ctx.inPacketSize * 8);
        if (this.ctx !== ctx || this.state !== 'connected') break;
        if (status !== 'ok' || !data) throw Error('USB 读取失败 · ' + status);
        const raw = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
        const bytes = driver.decode?.(raw, ctx.inPacketSize) ?? raw;
        if (bytes.length) this.receive(bytes);
        else await new Promise((resolve) => setTimeout(resolve, 1));
      }
    } catch (e) {
      if (this.ctx === ctx) this.fault(e);
    }
  }
  async write(bytes: Uint8Array, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const ctx = this.ctx;
    if (!ctx || this.state !== 'connected') throw Error('USB 未连接');
    const result = await ctx.device.transferOut(ctx.outEndpoint, bytes.slice());
    if (ctx !== this.ctx || result.status !== 'ok' || result.bytesWritten !== bytes.length)
      throw Error('USB 写入不完整，未重发');
  }
  async setSignals(s: Signals) {
    const ctx = this.ctx;
    if (!ctx || this.state !== 'connected') throw Error('USB 未连接');
    if (s.brk !== undefined || s.break !== undefined) throw Error('WebUSB 不支持 Break');
    const dtr = s.dtr ?? s.dataTerminalReady ?? this.dtr,
      rts = s.rts ?? s.requestToSend ?? this.rts;
    await this.driver!.signals(ctx, dtr, rts);
    if (ctx === this.ctx) {
      this.dtr = dtr;
      this.rts = rts;
    }
  }
  disconnect() {
    if (this.closing) return this.closing;
    this.transition('closing');
    this.ctx = undefined;
    globalThis.navigator?.usb?.removeEventListener?.('disconnect', this.unplug);
    this.closing = this.shutdown()
      .then(
        () => this.transition('disconnected'),
        (e) => {
          this.transition('fault');
          throw e;
        },
      )
      .finally(() => {
        this.closing = undefined;
      });
    return this.closing;
  }
  private async shutdown() {
    const device = this.device;
    if (!device) return;
    // Releasing/closing cancels the browser's pending transferIn. Never await a silent read first.
    for (const number of this.claimed.splice(0).reverse()) {
      try {
        await device.releaseInterface(number);
      } catch (e) {
        this.report(e);
      }
    }
    await device.close();
    owners.delete(device);
    this.device = undefined;
  }
}
