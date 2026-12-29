import { control, type UsbDriver } from './UsbDriver';

// 48 MHz clock, two divider ranges per prescaler. Prefer the lower
// clock when both settings yield the same rate.
function divisor(baud: number) {
  if (baud < 46 || baud > 3000000) throw Error('CH34x 波特率超出范围');
  let best = Infinity,
    value = 0;
  for (let ps = 3; ps >= 0; ps--) {
    for (const factor of [0, 1]) {
      const clock = 48000000 / 2 ** (12 - 3 * ps - factor);
      const div = Math.round(clock / baud);
      if (div < (factor ? 9 : 2) || div > 256) continue;
      const error = Math.abs(baud - clock / div);
      if (error < best) {
        best = error;
        value = ((256 - div) << 8) | 0x80 | (factor << 2) | ps;
      }
    }
  }
  if (!value) throw Error('CH34x 无可用分频值');
  return value;
}
export const Ch34xDriver: UsbDriver = {
  id: 'ch34x',
  label: 'CH340 / CH341',
  tier: 'verified',
  filters: [0x7523, 0x5523, 0x55d3].map((productId) => ({ vendorId: 0x1a86, productId })),
  async init(ctx, options) {
    const value = divisor(options.baudRate);
    const framing =
      0xc0 |
      (options.dataBits - 5) |
      (options.stopBits === 2 ? 4 : 0) |
      { none: 0, odd: 8, even: 0x18 }[options.parity];
    await control(ctx, 0xa1, 0, 0);
    await control(ctx, 0x9a, 0x1312, value);
    await control(ctx, 0x9a, 0x0f2c, 0);
    await control(ctx, 0x9a, 0x2518, framing);
  },
  signals: (ctx, dtr, rts) => control(ctx, 0xa4, 0xff ^ (dtr ? 0x20 : 0) ^ (rts ? 0x40 : 0), 0),
};
