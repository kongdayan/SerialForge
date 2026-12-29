import { JustFloatParser } from '../core/protocol/demux/vofa';
let parser: JustFloatParser;
self.onmessage = ({ data }: { data: { channels: number; bytes: Uint8Array; time: number } }) => {
  parser ??= new JustFloatParser(data.channels);
  const result = parser.push(data.bytes);
  self.postMessage(
    { ...result, time: data.time, consumed: data.bytes.length },
    { transfer: [result.values.buffer] },
  );
};
