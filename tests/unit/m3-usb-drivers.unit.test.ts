// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { stripFtdiHeaders } from '../../src/core/transport/usb/drivers/FtdiDriver';
import { resolveUsbDescriptor } from '../../src/core/transport/usb/usbDescriptor';

describe('M3 WebUSB Dynamic Descriptor Resolver & FTDI Per-Packet Modem Header Stripper', () => {
  it('strips 2-byte FTDI modem status headers on every USB maxPacketSize boundary', () => {
    // Idle 2-byte status heartbeat -> 0 payload bytes
    expect(stripFtdiHeaders(Uint8Array.of(0x01, 0x60), 64)).toEqual(new Uint8Array(0));

    // 3 packets over 8-byte maxPacketSize: [hdr, 1..6] + [hdr, 7..12] + [hdr, 13, 14]
    const raw = Uint8Array.of(
      0x01, 0x60, 1, 2, 3, 4, 5, 6,
      0x01, 0x60, 7, 8, 9, 10, 11, 12,
      0x01, 0x60, 13, 14,
    );
    expect(Array.from(stripFtdiHeaders(raw.slice(), 8))).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
    ]);

    expect(() => stripFtdiHeaders(Uint8Array.of(1, 2, 3), 2)).toThrow(/包长无效/);
  });

  it('resolves non-hardcoded Bulk IN/OUT endpoints for CDC-ACM and Vendor-specific interfaces', () => {
    const cdcDevice = {
      configuration: {
        interfaces: [
          {
            interfaceNumber: 0,
            alternates: [{ alternateSetting: 0, interfaceClass: 0x02, endpoints: [] }],
          },
          {
            interfaceNumber: 1,
            alternates: [
              {
                alternateSetting: 1,
                interfaceClass: 0x0a,
                endpoints: [
                  { type: 'bulk', direction: 'in', endpointNumber: 5, packetSize: 64 },
                  { type: 'bulk', direction: 'out', endpointNumber: 4, packetSize: 64 },
                ],
              },
            ],
          },
        ],
      },
    } as unknown as USBDevice;

    const cdc = resolveUsbDescriptor(cdcDevice, 'auto');
    expect(cdc).toEqual({
      control: { number: 0, alternate: 0 },
      data: { number: 1, alternate: 1 },
      cdc: true,
      inEndpoint: 5,
      outEndpoint: 4,
      inPacketSize: 64,
      outPacketSize: 64,
    });

    const vendorDevice = {
      configuration: {
        interfaces: [
          {
            interfaceNumber: 2,
            alternates: [
              {
                alternateSetting: 0,
                interfaceClass: 0xff,
                endpoints: [
                  { type: 'bulk', direction: 'in', endpointNumber: 3, packetSize: 512 },
                  { type: 'bulk', direction: 'out', endpointNumber: 6, packetSize: 512 },
                ],
              },
            ],
          },
        ],
      },
    } as unknown as USBDevice;

    const vendor = resolveUsbDescriptor(vendorDevice, 'vendor');
    expect(vendor.cdc).toBe(false);
    expect(vendor.inEndpoint).toBe(3);
    expect(vendor.outEndpoint).toBe(6);
    expect(vendor.inPacketSize).toBe(512);
    expect(() => resolveUsbDescriptor(vendorDevice, 'cdc')).toThrow(/缺少匹配的 USB UART/);
  });
});
