import { baudBytes, control, parityCode, type UsbDriver } from './UsbDriver';

export const Cp210xDriver: UsbDriver = {
  id: 'cp210x',
  label: 'CP210x',
  tier: 'verified',
  filters: [{ vendorId: 0x10c4 }],
  async init(ctx, options) {
    const index = ctx.data.number;
    await control(ctx, 0, 1, index, undefined, 'interface');
    await control(ctx, 0x1e, 0, index, baudBytes(options.baudRate), 'interface');
    const framing = (options.dataBits << 8) | (parityCode(options) << 4) | (options.stopBits === 2 ? 2 : 0);
    await control(ctx, 3, framing, index, undefined, 'interface');
  },
  signals: (ctx, dtr, rts) =>
    control(ctx, 7, 0x0300 | +dtr | (+rts << 1), ctx.data.number, undefined, 'interface'),
};
