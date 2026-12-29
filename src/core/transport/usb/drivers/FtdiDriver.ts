import { control, parityCode, type UsbDriver } from './UsbDriver';

export function stripFtdiHeaders(bytes: Uint8Array, packetSize: number) {
  if (packetSize < 3) throw Error('FTDI 端点包长无效');
  let offset = 0;
  for (let start = 0; start < bytes.length; start += packetSize) {
    const packet = bytes.subarray(start + 2, start + packetSize);
    bytes.set(packet, offset);
    offset += packet.length;
  }
  return bytes.subarray(0, offset);
}
export const FtdiDriver: UsbDriver = {
  id: 'ftdi',
  label: 'FTDI',
  tier: 'experimental',
  filters: [0x6001, 0x6010, 0x6014, 0x6015].map((productId) => ({ vendorId: 0x0403, productId })),
  async init(ctx, options) {
    const channel = ctx.data.number + 1;
    const { productId, deviceVersionMajor } = ctx.device;
    const highSpeed = productId === 0x6014 || (productId === 0x6010 && deviceVersionMajor >= 7);
    const fastClock = highSpeed && options.baudRate >= 1200;
    const eighths = Math.round((fastClock ? 96000000 : 24000000) / options.baudRate);
    if (eighths < 8 || eighths >= 0x20000) throw Error('FTDI 波特率超出范围');
    const fraction = [0, 3, 2, 4, 1, 5, 6, 7][eighths & 7]!;
    const divisor = eighths === 8 ? 0 : eighths === 12 ? 1 : (eighths >> 3) | (fraction << 14);
    const upper = (divisor >> 16) | (fastClock ? 2 : 0);
    const index = highSpeed || productId === 0x6010 ? (upper << 8) | channel : upper;
    await control(ctx, 0, 0, channel);
    await control(ctx, 3, divisor & 0xffff, index);
    await control(
      ctx,
      4,
      options.dataBits | (parityCode(options) << 8) | (options.stopBits === 2 ? 0x1000 : 0),
      channel,
    );
  },
  signals: (ctx, dtr, rts) => control(ctx, 1, 0x0300 | +dtr | (+rts << 1), ctx.data.number + 1),
  decode: stripFtdiHeaders,
};
