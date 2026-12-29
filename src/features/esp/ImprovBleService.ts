import { sum8 } from '../../core/protocol/checksum/crc';
import { ImprovClient } from './ImprovClient';

const uuid = (i: number) => '00467768-6228-2272-4663-27747826800' + i;
export const improvServiceUuid = uuid(0);
export class ImprovBleService {
  private server?: BluetoothRemoteGATTServer;
  private command?: BluetoothRemoteGATTCharacteristic;
  private cleanup: (() => void)[] = [];
  private result: number[] = [];
  readonly client = new ImprovClient(async (rpc) => {
    const tx = this.command;
    if (!tx) throw Error('BLE 未连接');
    const data = Uint8Array.of(...rpc, ...sum8(rpc));
    for (let i = 0; i < data.length; i += 20) {
      const part = data.slice(i, i + 20);
      if (tx.properties.write) await tx.writeValueWithResponse(part);
      else await tx.writeValueWithoutResponse(part);
    }
  }, true);
  async connect() {
    const device = await navigator.bluetooth.requestDevice({ filters: [{ services: [improvServiceUuid] }] });
    if (!device.gatt || device.gatt.connected) throw Error('GATT 不可用或设备已被占用');
    try {
      this.server = await device.gatt.connect();
      const lost = () => this.close();
      device.addEventListener('gattserverdisconnected', lost);
      this.cleanup.push(() => device.removeEventListener('gattserverdisconnected', lost));
      const service = await this.server.getPrimaryService(improvServiceUuid);
      this.command = await service.getCharacteristic(uuid(3));
      for (const type of [1, 2, 4]) {
        const ch = await service.getCharacteristic(uuid(type));
        const notify = () => {
          const dv = ch.value;
          if (!dv) return;
          const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength);
          if (type !== 4) return this.client.receive({ type, payload: bytes });
          for (const b of bytes) {
            this.result.push(b);
            if (this.result.length !== 3 + this.result[1]!) continue;
            const payload = Uint8Array.from(this.result.slice(0, -1));
            this.result = [];
            if (sum8(payload)[0] === b) this.client.receive({ type, payload });
            else this.client.receive({ type: 2, payload: Uint8Array.of(1) });
          }
        };
        ch.addEventListener('characteristicvaluechanged', notify);
        this.cleanup.push(() => ch.removeEventListener('characteristicvaluechanged', notify));
        await ch.startNotifications();
        if (type === 1)
          this.client.receive({ type, payload: Uint8Array.of((await ch.readValue()).getUint8(0)) });
      }
    } catch (e) {
      this.close();
      throw e;
    }
  }
  close() {
    this.cleanup.splice(0).forEach((fn) => fn());
    this.command = undefined;
    this.result = [];
    this.client.reset();
    this.server?.disconnect();
    this.server = undefined;
  }
}
