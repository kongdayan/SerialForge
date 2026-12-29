import { crc16Modbus } from '../protocol/checksum/crc';
import { redact } from '../protocol/template/ProtocolTemplateEngine';
import { TextCodec, type Encoding } from '../protocol/encoding/textCodec';

const kinds = [
  'rx',
  'tx',
  'connect',
  'disconnect',
  'reset',
  'baud',
  'flash',
  'trigger',
  'drop',
  'event',
] as const;
export type RecordType = (typeof kinds)[number];
export interface BinaryRecord {
  recordType: RecordType;
  sessionEpoch: number;
  seq: number;
  timestampUs: number;
  payload: Uint8Array;
}
export const segmentLimit = 16 * 1024 ** 2;
const magic = 0x53463401; // SF4 + version 1
const header = 25,
  overhead = header + 2;
const mask = new TextEncoder().encode('[redacted]\n');

function safeBytes(bytes: Uint8Array, encoding: Encoding, secrets?: ReadonlySet<string>) {
  // Never pass credential-bearing Improv command frames through a text decoder.
  if (new TextDecoder().decode(bytes.subarray(0, 6)) === 'IMPROV' && bytes[7] === 3) return mask;
  const codec = new TextCodec(encoding);
  try {
    const text = codec.decode(bytes, false);
    const safe = redact(text, secrets);
    return safe === text
      ? bytes
      : codec.encode(safe.replace(/[\r\n\0]+$/, '') + (text.match(/[\r\n\0]+$/)?.[0] ?? ''));
  } catch {
    return mask;
  }
}

export function encodeRecord(
  record: BinaryRecord,
  mode: 'redacted' | 'raw' = 'redacted',
  encoding: Encoding = 'utf-8',
  secrets?: ReadonlySet<string>,
) {
  const data = mode === 'raw' ? record.payload : safeBytes(record.payload, encoding, secrets);
  if (data.length + overhead > segmentLimit) throw Error('记录超过分段上限');
  const bytes = new Uint8Array(overhead + data.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, magic);
  bytes[4] = kinds.indexOf(record.recordType);
  view.setUint32(5, record.sessionEpoch, true);
  view.setUint32(9, record.seq, true);
  view.setFloat64(13, record.timestampUs, true);
  view.setUint32(21, data.length, true);
  bytes.set(data, header);
  bytes.set(crc16Modbus(bytes.subarray(0, -2)), bytes.length - 2);
  return bytes;
}

export function recoverSegmentedCapture(segments: Uint8Array[] | Uint8Array) {
  const records: BinaryRecord[] = [];
  for (const bytes of Array.isArray(segments) ? segments : [segments]) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    for (let i = 0; i < bytes.length;) {
      if (i + overhead > bytes.length || view.getUint32(i) !== magic) return records;
      const end = i + overhead + view.getUint32(i + 21, true);
      const recordType = kinds[bytes[i + 4]!];
      const timestampUs = view.getFloat64(i + 13, true);
      if (
        !recordType ||
        end > bytes.length ||
        !Number.isSafeInteger(timestampUs) ||
        !crc16Modbus(bytes.subarray(i, end - 2)).every((b, j) => bytes[end - 2 + j] === b)
      )
        return records;
      records.push({
        recordType,
        sessionEpoch: view.getUint32(i + 5, true),
        seq: view.getUint32(i + 9, true),
        timestampUs,
        payload: bytes.subarray(i + header, end - 2),
      });
      i = end;
    }
  }
  return records;
}

// Memory captures retain exactly the same framed bytes as disk. The v1
// exporter can point at subarrays of these frames without a second copy.
export class SegmentedCapture {
  readonly segments: Uint8Array[][] = [];
  private used = 0;
  constructor(private limit = segmentLimit) {}
  append(bytes: Uint8Array) {
    if (bytes.length > this.limit) throw Error('记录超过分段上限');
    if (!this.segments.length || this.used + bytes.length > this.limit) {
      this.segments.push([]);
      this.used = 0;
    }
    this.segments.at(-1)!.push(bytes);
    this.used += bytes.length;
    return bytes.subarray(header, -2);
  }
}

type Handle = Pick<FileSystemSyncAccessHandle, 'write' | 'flush' | 'close'>;
export function writeAll(file: Handle, bytes: Uint8Array<ArrayBuffer>, offset: number) {
  for (let pos = 0; pos < bytes.length;) {
    const n = file.write(bytes.subarray(pos), { at: offset + pos });
    if (!n) throw Error('OPFS 写盘失败');
    pos += n;
  }
}
export class SegmentWriter {
  private segment = 0;
  private offset = 0;
  private indexOffset = 0;
  private file?: Handle;
  private index?: Handle;
  constructor(
    private open: (path: string) => Promise<Handle>,
    private limit = segmentLimit,
  ) {}
  async append(bytes: Uint8Array<ArrayBuffer>) {
    if (bytes.length > this.limit) throw Error('记录超过分段上限');
    if (!this.file || this.offset + bytes.length > this.limit) {
      this.close();
      const name = String(++this.segment).padStart(6, '0');
      this.file = await this.open(name + '.bin');
      this.index = await this.open(name + '.idx');
      this.offset = this.indexOffset = 0;
    }
    writeAll(this.file, bytes, this.offset);
    // Index is advisory. Recovery scans the CRC-framed data even if the
    // last index write never reached disk.
    const entry = new Uint8Array(16);
    new DataView(entry.buffer).setUint32(0, this.offset, true);
    entry.set(bytes.subarray(9, 21), 4);
    writeAll(this.index!, entry, this.indexOffset);
    this.offset += bytes.length;
    this.indexOffset += entry.length;
  }
  flush() {
    this.file?.flush();
    this.index?.flush();
  }
  close() {
    try {
      this.flush();
    } finally {
      try {
        this.file?.close();
      } finally {
        this.index?.close();
        this.file = this.index = undefined;
      }
    }
  }
}
