import { sum8 } from '../../core/protocol/checksum/crc';
const magic = new TextEncoder().encode('IMPROV\x01');
export type ImprovPacket = { type: number; payload: Uint8Array };

export function encodeImprov(type: number, payload: Uint8Array) {
  if (![1, 2, 3, 4].includes(type) || payload.length > 255) throw Error('无效 Improv 包');
  const frame = Uint8Array.of(...magic, type, payload.length, ...payload, 0);
  frame.set(sum8(frame), frame.length - 1);
  return frame;
}

export function encodeRpc(command: number, fields: string[] = []) {
  const data: number[] = [];
  for (const field of fields) {
    const bytes = new TextEncoder().encode(field);
    if (bytes.length + data.length > 252) throw Error('Improv 参数过长');
    data.push(bytes.length, ...bytes);
  }
  return Uint8Array.of(command, data.length, ...data);
}

export function decodeRpc(data: Uint8Array) {
  if (data[1] !== data.length - 2) throw Error('Improv RPC 长度错误');
  const fields: string[] = [];
  for (let i = 2; i < data.length;) {
    const length = data[i++]!;
    if (i + length > data.length) throw Error('Improv 字段截断');
    fields.push(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(i, i + length)));
    i += length;
  }
  return { command: data[0]!, fields };
}

// At most one partial packet (265 bytes). A failed magic prefix belongs to
// the text stream, including a possible second "I" starting the next packet.
export class ImprovDecoder {
  private pending: number[] = [];
  private afterPacket = false;
  push(byte: number, text: (b: number) => void, packet: (p?: ImprovPacket) => void) {
    if (this.afterPacket) {
      this.afterPacket = false;
      if (byte === 10) return;
    }
    const p = this.pending;
    if (p.length < magic.length && byte !== magic[p.length]) {
      for (const b of p) text(b);
      p.length = 0;
      if (byte !== magic[0]) return text(byte);
    }
    p.push(byte);
    if (p.length === 10 + p[8]!) {
      const data = Uint8Array.from(p);
      p.length = 0;
      this.afterPacket = true;
      const type = data[7]!;
      packet(
        type >= 1 && type <= 4 && sum8(data.subarray(0, -1))[0] === byte
          ? { type, payload: data.slice(9, -1) }
          : undefined,
      );
    }
  }
}
