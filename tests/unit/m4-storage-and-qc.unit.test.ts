// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { SharedSlabRing } from '../../src/core/telemetry/SharedSlabRing';
import { encodeRecord, recoverSegmentedCapture } from '../../src/core/recording/SegmentedCapture';
import { SessionRuntime } from '../../src/core/session/SessionRuntime';
import { GenericSerialSimulatorTransport } from '../../src/core/transport/simulator/GenericSerialSimulatorTransport';
import { QcRunner, standardQc, exportQc } from '../../src/features/automation/QcRunner';

describe('M4 SharedSlabRing, Crash-Safe Segmented Capture, Serial Script Runner', () => {
  it('writes and reads wrapped chunks across SharedSlabRing and detects overwritten slow readers', () => {
    const writer = new SharedSlabRing(16);
    const reader = new SharedSlabRing(writer.buffer);

    writer.write(Uint8Array.from({ length: 12 }, (_, i) => i + 1));
    expect(Array.from(reader.readReserved(12)!)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);

    // Wrap around the 16-byte boundary
    writer.write(Uint8Array.of(91, 92, 93, 94, 95, 96, 97, 98));
    expect(Array.from(reader.readReserved(8)!)).toEqual([91, 92, 93, 94, 95, 96, 97, 98]);

    // Overwrite more than ring capacity before slow reader advances -> returns undefined safely
    const slowReader = new SharedSlabRing(writer.buffer);
    writer.write(new Uint8Array(16).fill(7));
    expect(slowReader.read(4, 0)).toBeUndefined();
  });

  it('redacts tokens on disk and recovers intact records before crash truncation (T12 & T16)', () => {
    const enc = new TextEncoder();
    const credentials = enc.encode('{"node":"gateway-01","token":"test-secret"}\r\n');
    const r1 = encodeRecord(
      { recordType: 'tx', sessionEpoch: 1, seq: 1, timestampUs: 1000, payload: credentials },
      'redacted',
    );
    const r2 = encodeRecord(
      {
        recordType: 'rx',
        sessionEpoch: 1,
        seq: 2,
        timestampUs: 2000,
        payload: enc.encode('{"ch1":500.25}\r\n'),
      },
      'redacted',
    );
    const r3Corrupted = encodeRecord(
      { recordType: 'rx', sessionEpoch: 1, seq: 3, timestampUs: 3000, payload: enc.encode('OK\r\n') },
      'redacted',
    ).subarray(0, 14); // Simulated power-loss mid-write truncation!

    const diskSegment = new Uint8Array(r1.length + r2.length + r3Corrupted.length);
    diskSegment.set(r1, 0);
    diskSegment.set(r2, r1.length);
    diskSegment.set(r3Corrupted, r1.length + r2.length);

    expect(new TextDecoder().decode(diskSegment)).not.toContain('test-secret');

    const recovered = recoverSegmentedCapture(diskSegment);
    expect(recovered).toHaveLength(2);
    expect(new TextDecoder().decode(recovered[0]!.payload)).toContain('"token":"••••••••"');
    expect(new TextDecoder().decode(recovered[1]!.payload)).toContain('500.25');
  });

  it('executes the preset and stops after a failed assertion', async () => {
    const runtime = new SessionRuntime(new GenericSerialSimulatorTransport());
    const runner = new QcRunner(runtime);
    await runtime.connect();
    try {
      const write = vi.spyOn(runtime.transport, 'write');
      await expect(runner.run([{ kind: 'send', text: 'AT' }, { kind: 'eval', text: 'x' }])).rejects.toThrow();
      await expect(runner.run([{ kind: 'repeat', count: 101, steps: standardQc }])).rejects.toThrow();
      expect(write).not.toHaveBeenCalled();
      const report = await runner.run(standardQc);
      expect(report.status).toBe('PASS');
      expect(report.rows.map((r) => r.step)).toEqual([
        'send', 'expect', 'read sys.ver', 'read ch1.gain', 'exec sys.ping',
      ]);
      const loop = await runner.run([
        { kind: 'repeat', count: 2, steps: [{ kind: 'delay', ms: 1 }, ...standardQc.slice(0, 2)] },
      ]);
      expect(loop.status).toBe('PASS');
      expect(loop.rows.filter((row) => row.step === 'expect')).toHaveLength(2);
      const failed = await runner.run([
        { kind: 'read', id: 'ch1.gain' },
        { kind: 'assert', id: 'ch1.gain', op: 'lt', value: 0 },
        { kind: 'exec', id: 'sys.reset' },
      ]);
      expect(failed.status).toBe('FAIL');
      expect(failed.rows).toHaveLength(2);
      expect(runtime.items['sys.reset']!.txStatus).toBe('idle');
      for (const result of [report, failed])
        for (const format of ['md', 'json', 'csv'] as const)
          expect(exportQc(result, format)).toContain(result.status);
    } finally {
      await runtime.disconnect();
    }
  });

  it('neutralizes CSV formula injection in report exports', () => {
    const csv = exportQc(
      {
        timestamp: '2026-12-29T00:00:00.000Z',
        sessionEpoch: 1,
        status: 'FAIL',
        rows: [{ step: 'read sys.ver', status: 'FAIL', ms: 12, detail: '=HYPERLINK("http://evil")' }],
      },
      'csv',
    );
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
  });
});
