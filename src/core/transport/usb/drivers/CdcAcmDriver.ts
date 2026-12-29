import { baudBytes, control, parityCode, type UsbDriver } from './UsbDriver';

export const CdcAcmDriver: UsbDriver = {
  id: 'cdc',
  label: 'CDC-ACM',
  tier: 'official',
  filters: [{ classCode: 2 }, { classCode: 10 }],
  async init(ctx, options) {
    const coding = baudBytes(options.baudRate, 7);
    coding.set([options.stopBits === 2 ? 2 : 0, parityCode(options), options.dataBits], 4);
    await control(ctx, 0x20, 0, ctx.control.number, coding, 'interface');
  },
  signals: (ctx, dtr, rts) =>
    control(ctx, 0x22, +dtr | (+rts << 1), ctx.control.number, undefined, 'interface'),
};
