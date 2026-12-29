import type { OpenThingProfile } from '../../profiles/schema/openThingSchema';
import { cleanProfile } from '../../profiles/urlCodec';
import type { Frame } from '../protocol/demux/BoundedStreamDemuxer';
import { redact } from '../protocol/template/ProtocolTemplateEngine';
import type { RingBuffer } from '../telemetry/RingBuffer';
import { formatHexBytes } from '../protocol/hex';
import { TextCodec } from '../protocol/encoding/textCodec';

export type CaptureMode = 'redacted' | 'raw';
export interface Packet {
  timestampUs: number;
  direction: Frame['direction'];
  bytes: Uint8Array;
}
export interface Capture {
  profile: OpenThingProfile;
  mode: CaptureMode;
  packets: Packet[];
}
function base64(bytes: Uint8Array) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
}
export function parseCapture(text: string): Capture {
  if (text.length > 24 * 1024 * 1024) throw Error('录制文件过大');
  const { version, mode, profile, packets } = JSON.parse(text);
  if (
    version !== 1 ||
    !['raw', 'redacted'].includes(mode) ||
    !Array.isArray(packets) ||
    packets.length > 100000
  )
    throw Error('无效录制格式');
  let last = 0,
    total = 0;
  return {
    mode,
    profile: cleanProfile(profile),
    packets: packets.map(({ timestampUs, direction, bytes }) => {
      if (
        !Number.isSafeInteger(timestampUs) ||
        timestampUs < last ||
        !['rx', 'tx', 'event'].includes(direction) ||
        typeof bytes !== 'string' ||
        bytes.length > 2 * 1024 * 1024
      )
        throw Error('无效录制包');
      last = timestampUs;
      const data = Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0));
      total += data.length;
      if (total > 12 * 1024 * 1024) throw Error('录制数据过大');
      return { timestampUs, direction, bytes: data };
    }),
  };
}
export type Format = 'sforge.json' | 'jsonl' | 'csv';
export function exportCapture(capture: Capture, format: Format = 'sforge.json') {
  const packets = capture.packets;
  if (format === 'csv')
    return [
      'timestamp_us,direction,hex',
      ...packets.map((p) => [p.timestampUs, p.direction, formatHexBytes(p.bytes)].join(',')),
    ].join('\n');
  const rows = packets.map((p) => ({ ...p, bytes: base64(p.bytes) }));
  if (format === 'jsonl') return rows.map((r) => JSON.stringify(r)).join('\n');
  return JSON.stringify({
    version: 1,
    profile: cleanProfile(capture.profile),
    mode: capture.mode,
    packets: rows,
  });
}
export function telemetryCsv(ring: RingBuffer) {
  const lines = ['timestamp_us,' + ring.channels.join(',')];
  for (let i = ring.start; i < ring.total; i++)
    lines.push([ring.time(i), ...ring.channels.map((_, c) => ring.get(i, c))].join(','));
  return lines.join('\n');
}
export class SessionRecorder {
  active = false;
  capture?: Capture;
  usedBytes = 0;
  full = false;
  constructor(readonly limit = 8 * 1024 * 1024) {}
  start(profile: OpenThingProfile, mode: CaptureMode = 'redacted') {
    this.capture = { profile: cleanProfile(profile), mode, packets: [] };
    this.usedBytes = 0;
    this.active = true;
    this.full = false;
  }
  stop() {
    this.active = false;
    return this.capture;
  }
  record(packet: Packet) {
    if (!this.active || !this.capture) return;
    const { packets, mode, profile } = this.capture;
    const { direction } = packet;
    let bytes = packet.bytes;
    if (mode === 'redacted' && !profile.enabledDemuxers.includes('justfloat')) {
      const codec = new TextCodec(profile.encoding);
      try {
        const line = codec.decode(bytes, false);
        const safe = redact(line);
        if (safe !== line)
          bytes = codec.encode(safe.replace(/[\r\n\0]+$/, '') + (line.match(/[\r\n\0]+$/)?.[0] ?? ''));
      } catch {
        bytes = new TextEncoder().encode('[redacted]\n');
      }
    }
    const size = bytes.length + 96;
    if (this.usedBytes + size > this.limit || packets.length >= 100000) {
      this.active = false;
      this.full = true;
      return;
    }
    this.usedBytes += size;
    packets.push({
      timestampUs: Math.max(packets.at(-1)?.timestampUs ?? 0, Math.round(packet.timestampUs)),
      direction,
      bytes: bytes.slice(),
    });
  }
}
