// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { RingBuffer } from '../../src/core/telemetry/RingBuffer';
import { EnvelopePyramid } from '../../src/core/telemetry/EnvelopePyramid';
import { MemoryBudgetManager } from '../../src/core/telemetry/MemoryBudgetManager';
import { JustFloatParser, fireWater } from '../../src/core/protocol/demux/vofa';
import { smartScaleProfile } from '../../src/profiles/builtin/smartScaleProfile';

describe('M2 Order-Preserving EnvelopePyramid, MemoryBudgetManager & VOFA+ Parsers', () => {
  it('preserves chronological min/max spike polarity inside L1 pyramid buckets', () => {
    const ring = new RingBuffer(['ch0'], 64);
    const pyramid = new EnvelopePyramid(ring);

    // Bucket 0 (indices 0..15): max (+500) appears BEFORE min (-400)
    for (let i = 0; i < 16; i++) {
      const val = i === 4 ? 500 : i === 11 ? -400 : 10;
      ring.push(i * 100, { ch0: val });
      pyramid.push(i, 0, val);
    }
    // Bucket 1 (indices 16..31): min (-300) appears BEFORE max (+600)
    for (let i = 16; i < 32; i++) {
      const val = i === 19 ? -300 : i === 27 ? 600 : 20;
      ring.push(i * 100, { ch0: val });
      pyramid.push(i, 0, val);
    }

    const visited: Array<{ idx: number; val: number | undefined }> = [];
    pyramid.query(0, 0, 32, 4, (idx, val) => visited.push({ idx, val }));
    const values = visited.map((v) => v.val);
    // Bucket 0 must emit 500 before -400; Bucket 1 must emit -300 before 600
    expect(values.indexOf(500)).toBeLessThan(values.indexOf(-400));
    expect(values.indexOf(-300)).toBeLessThan(values.indexOf(600));
  });

  it('scales ring capacity within 112 MiB desktop and 42 MiB mobile memory budgets', () => {
    const desktop4 = new MemoryBudgetManager(4, false);
    const desktop16 = new MemoryBudgetManager(16, false);
    const mobile4 = new MemoryBudgetManager(4, true);

    expect(desktop4.limitBytes).toBe(112 * 1024 * 1024);
    expect(mobile4.limitBytes).toBe(42 * 1024 * 1024);
    expect(desktop4.capacity).toBeGreaterThan(desktop16.capacity);
    expect(desktop4.capacity).toBeGreaterThan(mobile4.capacity);
    expect(desktop4.capacity % 4096).toBe(0);
  });

  it('resynchronizes JustFloat binary frames after leading garbage bytes and parses FireWater lines', () => {
    const parser = new JustFloatParser(2);
    const validFrame = new Uint8Array(12);
    const dv = new DataView(validFrame.buffer);
    dv.setFloat32(0, 12.5, true);
    dv.setFloat32(4, -3.25, true);
    validFrame.set([0x00, 0x00, 0x80, 0x7f], 8); // IEEE-754 +Infinity tail

    // Prepend 3 stray garbage bytes before two valid 12-byte frames
    const stream = new Uint8Array(3 + 24);
    stream.set([0xde, 0xad, 0xbe], 0);
    stream.set(validFrame, 3);
    stream.set(validFrame, 15);

    const res = parser.push(stream);
    expect(res.errors).toBe(1);
    // First frame sacrificed during resync on its +Inf tail, second frame recovered cleanly!
    expect(Array.from(res.values)).toEqual([12.5, -3.25]);

    // FireWater CSV parsing & AT response exclusion
    expect(fireWater('sensors: 120.5, 25.4, 60.2, 800', smartScaleProfile.channels)).toEqual({
      weight: 120.5,
      temp: 25.4,
      humi: 60.2,
      light: 800,
    });
    expect(fireWater('+WEIGHT_SCALE:1.05', smartScaleProfile.channels)).toBeUndefined();
    expect(fireWater('ERROR:bad_arg', smartScaleProfile.channels)).toBeUndefined();
  });
});
