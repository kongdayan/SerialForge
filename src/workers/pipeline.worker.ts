import { JustFloatParser } from '../core/protocol/demux/vofa';
import { SharedSlabRing } from '../core/telemetry/SharedSlabRing';
let slab: SharedSlabRing | undefined;
let parser: JustFloatParser;
self.onmessage = ({
  data,
}: {
  data: { buffer?: SharedArrayBuffer; channels: number; length: number; bytes?: Uint8Array; time: number };
}) => {
  if (data.buffer) {
    slab = new SharedSlabRing(data.buffer);
    return;
  }
  const bytes = data.bytes ?? slab!.readReserved(data.length)!;
  parser ??= new JustFloatParser(data.channels);
  const result = parser.push(bytes);
  self.postMessage(
    { ...result, time: data.time, consumed: bytes.length },
    { transfer: [result.values.buffer] },
  );
};
