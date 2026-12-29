import type { SerialOpenOptions } from '../../types';
import type { UsbDescriptor } from '../usbDescriptor';

export interface UsbDriver {
  id: 'cdc' | 'cp210x' | 'ch34x' | 'ftdi';
  label: string;
  tier: 'official' | 'verified' | 'experimental';
  filters: USBDeviceFilter[];
  init(ctx: DriverContext, options: SerialOpenOptions): Promise<void>;
  signals(ctx: DriverContext, dtr: boolean, rts: boolean): Promise<void>;
  decode?(bytes: Uint8Array, packetSize: number): Uint8Array;
}
export interface DriverContext extends UsbDescriptor {
  device: USBDevice;
}
export function baudBytes(baud: number, size = 4) {
  const bytes = new Uint8Array(size);
  new DataView(bytes.buffer).setUint32(0, baud, true);
  return bytes;
}
export const parityCode = (s: SerialOpenOptions) => ({ none: 0, odd: 1, even: 2 })[s.parity];
export async function control(
  ctx: DriverContext,
  request: number,
  value: number,
  index: number,
  data?: Uint8Array<ArrayBuffer>,
  recipient: USBRecipient = 'device',
) {
  const result = await ctx.device.controlTransferOut(
    {
      requestType: ctx.cdc ? 'class' : 'vendor',
      recipient,
      request,
      value,
      index,
    },
    data,
  );
  if (result.status !== 'ok' || (data && result.bytesWritten < data.length))
    throw Error('USB 控制传输失败 0x' + request.toString(16));
}
