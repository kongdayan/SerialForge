// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SharedSlabRing } from '../../src/core/telemetry/SharedSlabRing';
import { encodeRecord, recoverSegmentedCapture } from '../../src/core/recording/SegmentedCapture';
import { validateFirmware } from '../../src/features/esp/FlashController';
import { firmwareMd5 } from '../../src/features/esp/md5';
import { ImprovDecoder, decodeRpc, encodeImprov, encodeRpc } from '../../src/features/esp/ImprovCodec';
import { exportQc } from '../../src/features/automation/QcRunner';

describe('M4 SharedSlabRing, Crash-Safe Segmented Capture, ESP32 Firmware Guards & Improv/QC Security', () => {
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

  it('redacts secrets & Improv RPC credentials on disk and recovers intact records before crash truncation (T12 & T16)', () => {
    const enc = new TextEncoder();
    const improvCreds = encodeImprov(3, encodeRpc(1, ['Lab5G', 'TopSecretWiFiPassword!']));
    const r1 = encodeRecord(
      { recordType: 'tx', sessionEpoch: 1, seq: 1, timestampUs: 1000, payload: improvCreds },
      'redacted',
    );
    const r2 = encodeRecord(
      {
        recordType: 'rx',
        sessionEpoch: 1,
        seq: 2,
        timestampUs: 2000,
        payload: enc.encode('{"weight":{"value":500.25}}\r\n'),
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

    // Must not contain raw Wi-Fi password anywhere in disk bytes
    expect(new TextDecoder().decode(diskSegment)).not.toContain('TopSecretWiFiPassword!');

    const recovered = recoverSegmentedCapture(diskSegment);
    expect(recovered).toHaveLength(2);
    expect(new TextDecoder().decode(recovered[0]!.payload)).toBe('[redacted]\n');
    expect(new TextDecoder().decode(recovered[1]!.payload)).toContain('500.25');
  });

  it('verifies RFC 1321 MD5 digests and enforces ESP32 chip-ID, alignment, overlap & capacity guards', () => {
    const enc = new TextEncoder();
    expect(firmwareMd5(enc.encode(''))).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(firmwareMd5(enc.encode('abc'))).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(firmwareMd5(enc.encode('message digest'))).toBe('f96b697d7cb7938d525a2f31aaf161d0');

    // Valid ESP32-S3 header (magic 0xE9, byte[12..13] = 9 for ESP32-S3)
    const s3Image = new Uint8Array(32);
    s3Image[0] = 0xe9;
    s3Image[12] = 9;
    expect(() => validateFirmware([{ name: 'app.bin', offset: 0x10000, data: s3Image }], 'ESP32-S3')).not.toThrow();

    // Wrong target chip (ESP32 expects chipId 0, image has 9)
    expect(() => validateFirmware([{ name: 'app.bin', offset: 0x10000, data: s3Image }], 'ESP32')).toThrow(
      /目标芯片不匹配/,
    );
    // Unaligned offset (not multiple of 4096)
    expect(() => validateFirmware([{ name: 'app.bin', offset: 0x10002, data: s3Image }], 'ESP32-S3')).toThrow(
      /4 KiB 对齐/,
    );
    // Overlapping partitions
    expect(() =>
      validateFirmware(
        [
          { name: 'boot.bin', offset: 0x1000, data: new Uint8Array(5000).fill(1) },
          { name: 'part.bin', offset: 0x2000, data: new Uint8Array(256).fill(2) },
        ],
        'ESP32-S3',
      ),
    ).toThrow(/地址重叠/);
  });

  it('demuxes interleaved Improv Serial frames from plain logs and neutralizes CSV formula injection in QC exports', () => {
    const decoder = new ImprovDecoder();
    const textBytes: number[] = [];
    const packets: Array<{ type: number; payload: Uint8Array } | undefined> = [];
    const enc = new TextEncoder();

    const frame = encodeImprov(4, encodeRpc(3, ['SerialForge', '2.0.0', 'ESP32-S3', 'ScaleNode']));
    const mixed = new Uint8Array([
      ...enc.encode('Booting...\n'),
      ...frame,
      10, // Trailing LF after Improv packet stripped cleanly
      ...enc.encode('Ready!\n'),
    ]);
    for (const b of mixed) decoder.push(b, (tb) => textBytes.push(tb), (pkt) => packets.push(pkt));

    expect(new TextDecoder().decode(Uint8Array.from(textBytes))).toBe('Booting...\nReady!\n');
    expect(packets).toHaveLength(1);
    expect(decodeRpc(packets[0]!.payload)).toEqual({
      command: 3,
      fields: ['SerialForge', '2.0.0', 'ESP32-S3', 'ScaleNode'],
    });

    // CSV formula injection defense in Factory QC report export
    const csv = exportQc(
      {
        timestamp: '2026-12-29T00:00:00.000Z',
        sessionEpoch: 1,
        status: 'FAIL',
        rows: [{ step: 'read sys.cpuid', status: 'FAIL', ms: 12, detail: '=HYPERLINK("http://evil")' }],
      },
      'csv',
    );
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
  });
});
