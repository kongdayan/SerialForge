const MiB = 1024 * 1024;
export class MemoryBudgetManager {
  readonly limitBytes: number;
  readonly logBytes: number;
  readonly recordingBytes: number;
  readonly capacity: number;
  constructor(
    channels: number,
    mobile = globalThis.matchMedia?.('(pointer: coarse)').matches ?? false,
    slots = 1,
  ) {
    if (!Number.isInteger(channels) || channels < 1 || channels > 32) throw Error('通道数应为 1–32');
    this.limitBytes = ((mobile ? 42 : 112) * MiB) / slots;
    this.logBytes = Math.max(4 * MiB, ((mobile ? 4 : 12) * MiB) / slots);
    this.recordingBytes = ((mobile ? 2 : 8) * MiB) / slots;
    // Include timestamps, frame IDs, validity mask and three levels of five Uint16 offsets/counts.
    // Reserve a full second pool for a paused scope, plus transfer and decoder buffers.
    const bytesPerRow = 16 + 4 * channels + 10 * channels * (1 / 16 + 1 / 256 + 1 / 4096);
    const pool = (this.limitBytes - this.logBytes - this.recordingBytes - 4 * MiB) / 2;
    this.capacity = Math.floor(pool / bytesPerRow / 4096) * 4096;
  }
}
