// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { RingBuffer } from '../../src/core/telemetry/RingBuffer';
import { analyzeFft } from '../../src/renderers/scope/FftAnalyzer';
import { TriggerEngine, measureCursors } from '../../src/renderers/scope/TriggerEngine';
import { parseAnsi } from '../../src/renderers/terminal/ansi';

describe('M4 DSP Engine (Hann-FFT, Edge Triggers, Welford Cursors) & Safe ANSI Parser', () => {
  it('recovers exact 50 Hz sine frequency & amplitude with Hann window and rejects severe jitter', () => {
    const fs = 1000; // 1000 Hz -> 1000 us period
    const n = 1024;
    const f0 = (64 * fs) / n; // Exact bin center: 62.5 Hz (zero spectral leakage)
    const ring = new RingBuffer(['sig'], 2048);
    for (let i = 0; i < n; i++) {
      const t = i / fs;
      ring.push(i * 1000, { sig: 12.5 + 3.0 * Math.sin(2 * Math.PI * f0 * t) });
    }
    const res = analyzeFft(ring, 0, n);
    expect(res.sampleRate).toBeCloseTo(1000, 3);
    expect(res.frequency).toBeCloseTo(62.5, 3);
    expect(res.amplitude).toBeCloseTo(3.0, 2);

    // Inject >20% USB packetized timestamp jitter -> must reject unless explicit rate is supplied
    const jittered = new RingBuffer(['sig'], 512);
    for (let i = 0; i < 256; i++) {
      const jitterUs = i % 5 === 0 ? 1800 : 800;
      const prev = i === 0 ? 0 : jittered.time(i - 1);
      jittered.push(prev + jitterUs, { sig: Math.sin(i * 0.2) });
    }
    expect(() => analyzeFft(jittered, 0, 256)).toThrow(/抖动过大/);
    expect(analyzeFft(jittered, 0, 256, 256, 1000).sampleRate).toBe(1000);
  });

  it('latches Single-shot rising/falling edge triggers and computes accurate cursor Vpp & RMS', () => {
    const ring = new RingBuffer(['w'], 128);
    for (let i = 0; i < 40; i++) {
      ring.push(i * 10_000, { w: i < 15 ? 10 : 100 });
    }
    const trig = new TriggerEngine('Single', 0, 'rising', 50);
    trig.arm(0);
    const hitTime = trig.scan(ring, 50_000);
    expect(hitTime).toBe(15 * 10_000);
    expect(trig.latched).toBe(true);
    // Once latched in Single mode, subsequent scans do not re-fire until re-armed
    expect(trig.scan(ring, 50_000)).toBeUndefined();

    const stats = measureCursors(ring, 0, 10 * 10_000, 20 * 10_000)!;
    expect(stats.dt).toBeCloseTo(0.1, 5);
    expect(stats.hz).toBeCloseTo(10, 5);
    expect(stats.dy).toBeCloseTo(90, 5);
    expect(stats.vpp).toBeCloseTo(90, 5);
    expect(stats.rms).toBeGreaterThan(40);
  });

  it('renders ESP-IDF SGR colors safely while stripping OSC hyperlinks and control-sequence injections', () => {
    const spans = parseAnsi(
      '\x1b[0;32mI (124) wifi: ready\x1b[0m \x1b[1;31mE (125) crc!\x1b[0m\x1b]8;;javascript:alert(1)\x07SAFE\x1b]8;;\x07\x07',
    );
    expect(spans).toEqual([
      { text: 'I (124) wifi: ready', color: '#32bc79', bold: false },
      { text: ' ', color: undefined, bold: false },
      { text: 'E (125) crc!', color: '#ef5350', bold: true },
      { text: 'SAFE', color: undefined, bold: false },
    ]);
  });
});
