import {
  TransportBase,
  type ITransportAdapter,
  type TransportConnectOptions,
  type TransportCapabilities,
} from '../types';

export function normalizeUuid(input: string) {
  const uuid = input.trim().toLowerCase();
  if (/^[0-9a-f]{4}$/.test(uuid)) return '0000' + uuid + '-0000-1000-8000-00805f9b34fb';
  if (!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/.test(uuid)) throw Error('请输入 16 位或 128 位 BLE UUID');
  return uuid;
}
export const bleProfiles = {
  nus: {
    service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e',
    tx: '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
    rx: '6e400003-b5a3-f393-e0a9-e50e24dcca9e',
  },
  hm10: { service: normalizeUuid('ffe0'), tx: normalizeUuid('ffe1'), rx: normalizeUuid('ffe1') },
  microchip: {
    service: '49535343-fe7d-4ae5-8fa9-9fafd205e455',
    rx: '49535343-1e4d-4bd9-ba61-23c647249616',
    tx: '49535343-8841-43f4-a8d4-ecbe34729bb3',
  },
};
export const chunkSizes = [20, 64, 128, 180, 244] as const;
export interface BleOptions {
  profile: keyof typeof bleProfiles | 'custom';
  service: string;
  tx: string;
  rx: string;
  configuredChunkBytes: (typeof chunkSizes)[number];
}
const owners = new WeakSet<BluetoothDevice>();
export class WebBluetoothTransport extends TransportBase implements ITransportAdapter {
  readonly id = 'ble';
  readonly kind = 'web-ble';
  label = 'Web Bluetooth';
  readonly capabilities: TransportCapabilities = {
    baudChangeMode: 'unsupported',
    canControlSignals: false,
    canReadSignals: false,
    supportsRawBinary: true,
    configuredChunkBytes: 20,
    verifiedChunkBytes: null,
    negotiatedMtu: null,
  };
  readonly options: BleOptions;
  private device?: BluetoothDevice;
  private tx?: BluetoothRemoteGATTCharacteristic;
  private rx?: BluetoothRemoteGATTCharacteristic;
  private tail = Promise.resolve();
  private generation = 0;
  private queued = 0;
  private queuedBytes = 0;
  constructor(options: Partial<BleOptions> = {}) {
    super();
    this.options = { profile: 'nus', service: '', tx: '', rx: '', configuredChunkBytes: 20, ...options };
    this.capabilities.configuredChunkBytes = this.options.configuredChunkBytes;
  }
  async connect({ sessionEpoch = this.epoch + 1 }: TransportConnectOptions = {}) {
    if (this.state !== 'disconnected') throw Error('请先断开蓝牙');
    this.epoch = sessionEpoch;
    this.transition('connecting');
    try {
      const { profile, configuredChunkBytes } = this.options;
      if (!chunkSizes.includes(configuredChunkBytes)) throw Error('BLE 分片大小无效');
      this.capabilities.configuredChunkBytes = configuredChunkBytes;
      const ids = profile === 'custom' ? this.options : bleProfiles[profile];
      const serviceId = normalizeUuid(ids.service),
        txId = normalizeUuid(ids.tx),
        rxId = normalizeUuid(ids.rx);
      if (!globalThis.navigator?.bluetooth) throw Error('Web Bluetooth 不可用，请检查安全上下文与蓝牙权限');
      const device = await navigator.bluetooth.requestDevice({
        acceptAllDevices: true,
        optionalServices: [serviceId],
      });
      if (!device.gatt || owners.has(device) || device.gatt.connected)
        throw Error('GATT 不可用或设备已被占用');
      owners.add(device);
      this.device = device;
      device.addEventListener('gattserverdisconnected', this.lost);
      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(serviceId);
      this.tx = await service.getCharacteristic(txId);
      this.rx = rxId === txId ? this.tx : await service.getCharacteristic(rxId);
      if (!this.tx.properties.writeWithoutResponse && !this.tx.properties.write)
        throw Error('BLE TX 特征不可写');
      this.rx.addEventListener('characteristicvaluechanged', this.notify);
      await this.rx.startNotifications();
      if (this.device !== device || !server.connected) throw Error('GATT 连接中断');
      this.label = 'BLE · ' + profile.toUpperCase();
      this.transition('connected');
    } catch (e) {
      await this.disconnect();
      throw e;
    }
  }
  private notify = (event: Event) => {
    if (event.target !== this.rx || this.state !== 'connected') return;
    const dv = this.rx?.value;
    if (dv) this.receive(new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength).slice());
  };
  private lost = () => {
    if (this.state !== 'connected') return;
    this.generation++;
    this.report(Error('蓝牙 GATT 连接已断开'));
    this.transition('fault');
  };
  write(payload: Uint8Array, signal?: AbortSignal) {
    const generation = this.generation;
    if (!this.tx || this.state !== 'connected') return Promise.reject(Error('BLE 未连接'));
    if (this.queued >= 256 || this.queuedBytes + payload.length > 1048576)
      return Promise.reject(Error('BLE 发送队列已满'));
    const tx = this.tx,
      bytes = payload.slice();
    this.queued++;
    this.queuedBytes += bytes.length;
    const job = this.tail
      .then(async () => {
        const size = this.options.configuredChunkBytes;
        for (let offset = 0; offset < bytes.length; offset += size) {
          signal?.throwIfAborted();
          if (generation !== this.generation) throw Error('BLE 连接已变更');
          const chunk = bytes.subarray(offset, offset + size);
          try {
            if (tx.properties.writeWithoutResponse && tx.writeValueWithoutResponse)
              await tx.writeValueWithoutResponse(chunk);
            else if (tx.properties.write && tx.writeValueWithResponse) await tx.writeValueWithResponse(chunk);
            else await tx.writeValue(chunk);
          } catch (cause) {
            if (generation !== this.generation) throw cause;
            if (chunk.length > 20) {
              this.capabilities.configuredChunkBytes = this.options.configuredChunkBytes = 20;
              const error = Error('BLE 分片写入失败，后续降至 20 B。可能已部分发送，未自动重发', { cause });
              this.report(error);
              throw error;
            }
            throw cause;
          }
          if (generation !== this.generation) throw Error('BLE 连接已变更');
        }
      })
      .finally(() => {
        this.queued--;
        this.queuedBytes -= bytes.length;
      });
    this.tail = job.catch(() => {});
    return job;
  }
  async disconnect() {
    this.transition('closing');
    this.generation++;
    this.rx?.removeEventListener('characteristicvaluechanged', this.notify);
    this.tx = this.rx = undefined;
    const device = this.device;
    if (device) {
      device.removeEventListener('gattserverdisconnected', this.lost);
      device.gatt?.disconnect();
      owners.delete(device);
      this.device = undefined;
    }
    this.tail = Promise.resolve();
    this.transition('disconnected');
  }
}
