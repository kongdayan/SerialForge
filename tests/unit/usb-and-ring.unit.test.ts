// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { lookupUsbChip } from '../../src/core/transport/serial/usbChipDb';
import { FrameStore, RingBuffer } from '../../src/core/telemetry/RingBuffer';

describe('USB VID:PID Fingerprint DB & Bounded Telemetry/Frame Buffers', () => {
  it('identifies common MCU & UART bridge silicon and formats unknown VID:PID hex cleanly', () => {
    expect(lookupUsbChip(0x10c4, 0xea60)).toBe('CP2102 · 10C4:EA60');
    expect(lookupUsbChip(0x1a86, 0x7523)).toBe('CH340 · 1A86:7523');
    expect(lookupUsbChip(0x303a, 0x1001)).toBe('ESP32-S3 USB-JTAG · 303A:1001');
    expect(lookupUsbChip(0x0483, 0x5740)).toBe('STM32 VCP · 0483:5740');
    expect(lookupUsbChip(0x2e8a, 0x000a)).toBe('RP2040 · 2E8A:000A');
    expect(lookupUsbChip(0x1234, 0x00ab)).toBe('USB Serial · 1234:00AB');
    expect(lookupUsbChip(undefined, undefined)).toBe('Web Serial');
  });

  it('supports RingBuffer wraparound, binary search lowerBound, isolated snapshots, and clear()', () => {
    const ring = new RingBuffer(['weight', 'temp'], 4);
    for (let i = 1; i <= 6; i++) {
      ring.push(i * 1000, i % 2 === 0 ? { weight: i * 10, temp: 25 } : { weight: i * 10 });
    }
    expect(ring.length).toBe(4);
    expect(ring.start).toBe(2);
    expect(ring.get(1, 0)).toBeUndefined(); // Evicted
    expect(ring.get(2, 0)).toBeCloseTo(30);
    expect(ring.get(2, 1)).toBeUndefined(); // Missing temp on odd sample
    expect(ring.get(3, 1)).toBeCloseTo(25);
    expect(ring.lowerBound(4500)).toBe(4); // Timestamp 5000

    const snap = ring.snapshot();
    ring.clear();
    expect(ring.length).toBe(0);
    expect(snap.length).toBe(4);
    expect(snap.get(5, 0)).toBeCloseTo(60);
  });

  it('enforces FrameStore byteLimit eviction and clear() across all 3 category indexes', () => {
    const store = new FrameStore(100, 120);
    for (let i = 0; i < 5; i++) {
      store.push({
        frameId: i + 1,
        direction: 'rx',
        kind: i % 2 === 0 ? 'log' : 'telemetry',
        rawBytes: new Uint8Array(50),
        text: 'frame-' + i,
        timestampUs: i * 100,
      });
    }
    // 120 byte limit -> at most 2 frames of 50B fit at once
    expect(store.view('all').length).toBe(2);
    expect(store.view('all').at(0)?.text).toBe('frame-3');
    expect(store.view('all').at(1)?.text).toBe('frame-4');

    store.clear();
    expect(store.view('all').length).toBe(0);
    expect(store.view('log').length).toBe(0);
    expect(store.view('telemetry').length).toBe(0);
  });
});
