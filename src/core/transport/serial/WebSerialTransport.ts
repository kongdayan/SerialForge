import {
  TransportBase,
  serialDefaults,
  type ITransportAdapter,
  type TransportConnectOptions,
  type Signals,
} from '../types';
import { lookupUsbChip } from './usbChipDb';

type Pulse = Signals & { ms?: number };
export const resetSequences = {
  'classic-esp32': [{ dtr: false, rts: true, ms: 100 }, { dtr: true, rts: false, ms: 50 }, { dtr: false }],
  'esp-usb-jtag': [
    { rts: false, dtr: false, ms: 100 },
    { dtr: true, rts: false, ms: 100 },
    { rts: true },
    { dtr: false, rts: true, ms: 100 },
    { rts: false, dtr: false },
  ],
  'dtr-pulse': [{ dtr: true, ms: 100 }, { dtr: false }],
} satisfies Record<string, Pulse[]>;
export type ResetSequence = keyof typeof resetSequences;
export class WebSerialTransport extends TransportBase implements ITransportAdapter {
  readonly id = 'serial';
  readonly kind = 'web-serial';
  label = 'Web Serial';
  readonly capabilities = {
    baudChangeMode: 'reopen',
    canControlSignals: true,
    canReadSignals: true,
    supportsRawBinary: true,
    configuredChunkBytes: null,
    verifiedChunkBytes: null,
    negotiatedMtu: null,
  } as const;
  closeDurationMs = 0;
  usingByob = false;
  openOptions = { ...serialDefaults };
  private port?: SerialPort;
  private reader?: ReadableStreamDefaultReader<Uint8Array> | ReadableStreamBYOBReader;
  private writer?: WritableStreamDefaultWriter<Uint8Array>;
  private reading?: Promise<void>;
  private closing?: Promise<void>;
  private opened = false;
  private generation = 0;
  constructor(private selected?: SerialPort) {
    super();
  }
  private async choosePort() {
    const serial = globalThis.navigator?.serial;
    if (this.selected) {
      const info = this.selected.getInfo?.() ?? {};
      const matches = (await serial?.getPorts?.())?.filter((port) => {
        const candidate = port.getInfo();
        return candidate.usbVendorId === info.usbVendorId && candidate.usbProductId === info.usbProductId;
      });
      if (!matches || (matches.length === 1 && matches[0] === this.selected)) return this.selected;
    }
    if (!serial?.requestPort) throw Error('存在同型号设备，请手动选择串口');
    return serial.requestPort();
  }
  connect(options: TransportConnectOptions = {}) {
    return this.open(options);
  }
  private async open(
    { sessionEpoch = this.epoch + 1, ...settings }: TransportConnectOptions,
    borrowed?: SerialPort,
  ) {
    if (this.state !== 'disconnected') throw Error('请先断开当前连接');
    this.epoch = sessionEpoch;
    this.generation++;
    this.transition('connecting');
    try {
      const options = { ...serialDefaults, ...settings };
      if (!Number.isInteger(options.baudRate) || options.baudRate <= 0 || options.baudRate > 12000000)
        throw Error('波特率应为 1–12000000');
      if (!this.selected && !globalThis.navigator?.serial)
        throw Error('当前环境不支持 Web Serial，请使用桌面 Chrome / Edge');
      const port = borrowed ?? (await this.choosePort());
      this.port = port;
      const info = port.getInfo?.() ?? {};
      this.label = lookupUsbChip(info.usbVendorId, info.usbProductId);
      try {
        await port.open(options);
      } catch (error) {
        if (options.bufferSize !== 1048576) throw error;
        options.bufferSize = 65536;
        await port.open(options);
      }
      this.opened = true;
      this.openOptions = options;
      if (!port.readable || !port.writable) throw Error('串口读写流不可用');
      this.writer = port.writable.getWriter();
      const stream = port.readable;
      let byob: ReadableStreamBYOBReader | undefined;
      try {
        byob = stream.getReader({ mode: 'byob' });
      } catch {
        /* Non-byte streams only support the default reader. */
      }
      this.usingByob = !!byob;
      this.reader = byob ?? stream.getReader();
      port.addEventListener?.('disconnect', this.unplug);
      this.transition('connected');
      this.reading = this.readLoop(this.reader, byob);
    } catch (error) {
      if (this.opened) await this.disconnect();
      else this.transition('disconnected');
      throw error;
    }
  }
  private unplug = () => this.fail(Error('设备已拔出'));
  private fail(err: unknown) {
    if (this.state !== 'connected') return;
    this.report(err);
    this.transition('fault');
  }
  private async readLoop(reader: NonNullable<typeof this.reader>, byob?: ReadableStreamBYOBReader) {
    const size = 32768;
    const pool = byob ? Array.from({ length: 8 }, () => new ArrayBuffer(size)) : [];
    try {
      while (this.state === 'connected') {
        const result = byob
          ? await byob.read(new Uint8Array(pool.shift() ?? new ArrayBuffer(size)))
          : await (reader as ReadableStreamDefaultReader<Uint8Array>).read();
        if (result.done) {
          this.fail(Error('串口读取已结束'));
          break;
        }
        if (this.state !== 'connected') break;
        const bytes = result.value;
        // BYOB transfers the supplied buffer. Only the returned view owns it now.
        this.receive(byob ? bytes.slice() : bytes);
        if (byob && bytes.buffer instanceof ArrayBuffer && bytes.buffer.byteLength === size)
          pool.push(bytes.buffer);
      }
    } catch (error) {
      this.fail(error);
    } finally {
      reader.releaseLock();
      this.reader = undefined;
      this.usingByob = false;
    }
  }
  async write(payload: Uint8Array, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.state !== 'connected' || !this.writer) throw Error('串口未连接');
    try {
      await this.writer.write(payload);
    } catch (error) {
      this.fail(error);
      throw error;
    }
  }
  disconnect(): Promise<void> {
    if (this.closing) return this.closing;
    if (this.state === 'disconnected') return Promise.resolve();
    if (this.state === 'connecting' && !this.opened) return Promise.reject(Error('正在打开端口'));
    this.transition('closing');
    const start = performance.now();
    let timeout: ReturnType<typeof setTimeout>;
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(Error('关闭超时，请检查或重新插拔设备')), 5000);
    });
    const shutdown = this.shutdown();
    this.closing = Promise.race([shutdown, deadline])
      .then(
        () => this.transition('disconnected'),
        (error) => {
          this.report(error);
          this.transition('fault');
          throw error;
        },
      )
      .finally(() => {
        clearTimeout(timeout);
        this.closeDurationMs = performance.now() - start;
        const clear = () => {
          this.closing = undefined;
        };
        shutdown.then(clear, clear);
      });
    return this.closing;
  }
  private async shutdown() {
    this.port?.removeEventListener?.('disconnect', this.unplug);
    try {
      await this.reader?.cancel();
    } catch (error) {
      this.report(error);
    }
    await this.reading;
    const writer = this.writer;
    if (writer) {
      try {
        await writer.abort();
      } catch (error) {
        this.report(error);
      } finally {
        writer.releaseLock();
        this.writer = undefined;
      }
    }
    if (this.opened) {
      await this.port!.close();
      this.opened = false;
    }
  }
  async setSignals(s: Signals) {
    if (!this.port || this.state !== 'connected') throw Error('串口未连接');
    const rts = s.rts ?? s.requestToSend;
    if (this.openOptions.flowControl === 'hardware' && rts !== undefined) throw Error('硬件流控占用 RTS');
    const signals: SerialOutputSignals = {};
    if (rts !== undefined) signals.requestToSend = rts;
    if ((s.dtr ?? s.dataTerminalReady) !== undefined)
      signals.dataTerminalReady = s.dtr ?? s.dataTerminalReady;
    if ((s.brk ?? s.break) !== undefined) signals.break = s.brk ?? s.break;
    await this.port.setSignals(signals);
  }
  async getSignals() {
    if (!this.port || this.state !== 'connected') throw Error('串口未连接');
    const s = await this.port.getSignals();
    return { cts: s.clearToSend, dsr: s.dataSetReady, dcd: s.dataCarrierDetect, ri: s.ringIndicator };
  }
  async reset(sequence: ResetSequence | Pulse[]) {
    const generation = this.generation;
    const pulses: Pulse[] = typeof sequence === 'string' ? resetSequences[sequence] : sequence;
    for (const { ms, ...signals } of pulses) {
      if (this.generation !== generation) throw Error('连接已变更');
      await this.setSignals(signals);
      if (ms) await new Promise((r) => setTimeout(r, ms));
    }
  }
  async detachNativePort() {
    await this.disconnect();
    const port = this.port;
    this.selected = this.port = undefined;
    return port ?? null;
  }
  async reattachNativePort(port: SerialPort, options: TransportConnectOptions) {
    if (this.state !== 'disconnected') throw Error('串口正在使用');
    this.selected = port;
    await this.open(options, port);
  }
}
