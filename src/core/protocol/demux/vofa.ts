import type { Channel } from '../../../profiles/schema/openThingSchema';

export function fireWater(text: string, channels: Channel[]) {
  if (text.length > 2048) return;
  const colon = text.indexOf(':');
  const body = colon < 0 ? text : text.slice(colon + 1);
  if (!body.trim() || (colon >= 0 && (text.startsWith('+') || text.startsWith('ERROR:')))) return;
  const parts = body.split(',');
  if (parts.length > channels.length) return;
  const samples: Record<string, number> = {};
  for (let i = 0; i < parts.length; i++) {
    const s = parts[i]!.trim();
    if (!s || s === 'NaN') continue;
    if (!/^[+\d.eE-]+$/.test(s) || !Number.isFinite(Math.fround(Number(s)))) return;
    samples[channels[i]!.id] = Number(s);
  }
  return samples;
}

export interface FloatBatch {
  values: Float32Array;
  errors: number;
}
// Fixed-width payload. Never scan an aligned float payload for delimiters.
// On desync look for the next exact +Infinity, keeping at most one frame.
export class JustFloatParser {
  private frame: Uint8Array;
  private view: DataView;
  private used = 0;
  private syncing = false;
  private tail = 0;
  constructor(readonly channels = 4) {
    if (!Number.isInteger(channels) || channels < 1 || channels > 32) throw Error('无效 JustFloat 通道数');
    this.frame = new Uint8Array((channels + 1) * 4);
    this.view = new DataView(this.frame.buffer);
  }
  reset() {
    this.used = 0;
    this.syncing = false;
    this.tail = 0;
  }
  push(bytes: Uint8Array): FloatBatch {
    const out = new Float32Array(Math.ceil(bytes.length / this.frame.length) * this.channels);
    let count = 0,
      errors = 0;
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i]!;
      this.tail = (this.tail << 8) | b;
      this.frame[this.used++] = b;
      if (this.used !== this.frame.length) {
        if (this.syncing && this.tail === 0x807f) this.reset();
        continue;
      }
      this.used = 0;
      if (this.tail !== 0x807f) {
        if (!this.syncing) errors++;
        this.syncing = true;
        continue;
      }
      this.syncing = false;
      for (let c = 0; c < this.channels; c++) {
        const n = this.view.getFloat32(c * 4, true);
        out[count++] = Number.isFinite(n) ? n : NaN;
      }
    }
    return { values: out.subarray(0, count), errors };
  }
}
