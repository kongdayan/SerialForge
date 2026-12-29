import { smartScaleProfile } from '../../../profiles/builtin/smartScaleProfile';
import type { Capture, Packet } from '../../recording/SessionRecorder';
import { TransportBase, type ITransportAdapter, type TransportConnectOptions } from '../types';

export const demoCapture: Capture = {
  profile: smartScaleProfile,
  mode: 'redacted',
  packets: Array.from({ length: 240 }, (_, i) => ({
    direction: 'rx',
    timestampUs: i * 50000,
    bytes: new TextEncoder().encode(
      (i % 40 === 0
        ? '+WEIGHT_SCALE:1.05'
        : JSON.stringify({
            seq: i,
            weight: { value: 500 + 20 * Math.sin(i / 7) },
            dht: { temp: 24 + Math.cos(i / 13), humi: 55 + Math.sin(i / 4) },
            light: 400 + (i % 25),
          })) + '\r\n',
    ),
  })),
};
export const speeds = [0.25, 1, 4, 10] as const;
export type Faults = { fragment: boolean; coalesce: boolean; drop: boolean; corrupt: boolean };
// Stateless indexed noise makes fault choices independent of play/pause, speed and timer granularity.
function noise(i: number) {
  let n = Math.imul(i + 1, 0x9e3779b1);
  n = Math.imul(n ^ (n >>> 16), 0x85ebca6b);
  return (n ^ (n >>> 13)) >>> 0;
}
// Raw mode preserves transfer boundaries, which need not be line boundaries.
// Reassemble only for stepping and fault selection, keeping exact line endings.
function lines(packets: Packet[]) {
  const out: Packet[] = [];
  let pending = new Uint8Array(65538),
    used = 0,
    time = 0;
  const finish = () => {
    if (out.length >= 100000) throw Error('回放帧数超过 100000');
    out.push({ direction: 'rx', timestampUs: time, bytes: pending.slice(0, used) });
    used = 0;
  };
  for (const p of packets) {
    for (const b of p.bytes) {
      if (used && pending[used - 1] === 13 && b !== 10) finish();
      time = p.timestampUs;
      pending[used++] = b;
      if (b === 10 || b === 0 || used === pending.length) finish();
    }
  }
  if (used) finish();
  return out;
}
export class ReplayTransport extends TransportBase implements ITransportAdapter {
  readonly id = 'replay';
  readonly kind = 'replay';
  readonly label = '录制回放';
  readonly capabilities = {
    baudChangeMode: 'unsupported',
    canControlSignals: false,
    canReadSignals: false,
    supportsRawBinary: true,
    configuredChunkBytes: null,
    verifiedChunkBytes: null,
    negotiatedMtu: null,
  } as const;
  faults: Faults = { fragment: false, coalesce: false, drop: false, corrupt: false };
  speed: (typeof speeds)[number] = 1;
  playing = false;
  position = 0;
  dropped = 0;
  private frames: Packet[] = [];
  private stride = 0;
  private binary = new Uint8Array();
  private binaryStart = 0;
  private cycle = 0;
  private time(index: number) {
    return this.cycle + (this.stride ? this.binaryStart + index * 20 : this.frames[index]!.timestampUs);
  }
  private bytes(index: number) {
    return this.stride
      ? this.binary.subarray(index * this.stride, (index + 1) * this.stride)
      : this.frames[index]!.bytes;
  }
  private timer?: ReturnType<typeof setTimeout>;
  private due = 0;
  private remaining = 0;
  constructor(public capture = demoCapture) {
    super();
  }
  get length() {
    return this.stride ? Math.floor(this.binary.length / this.stride) : this.frames.length;
  }
  async connect({ sessionEpoch = this.epoch + 1 }: TransportConnectOptions = {}) {
    this.epoch = sessionEpoch;
    const packets = this.capture.packets.filter((p) => p.direction === 'rx');
    const { profile } = this.capture;
    this.stride = profile.enabledDemuxers.includes('justfloat')
      ? ((profile.justFloatChannels ?? 4) + 1) * 4
      : 0;
    if (this.stride) {
      // A captured worker transfer can span hundreds of frames. Index these
      // by byte offset, not JS objects, so step/drop/corrupt operate on frames.
      this.binary = new Uint8Array(packets.reduce((n, p) => n + p.bytes.length, 0));
      let offset = 0;
      for (const p of packets) {
        this.binary.set(p.bytes, offset);
        offset += p.bytes.length;
      }
      const first = packets[0];
      this.binaryStart = first
        ? first.timestampUs - Math.max(0, Math.floor(first.bytes.length / this.stride) - 1) * 20
        : 0;
    } else this.frames = this.capture.mode === 'raw' && profile.eol !== 'NONE' ? lines(packets) : packets;
    this.position = this.dropped = this.remaining = this.cycle = 0;
    this.transition('connected');
  }
  async disconnect() {
    this.pause();
    this.frames = [];
    this.binary = new Uint8Array();
    this.transition('disconnected');
  }
  async write(_bytes: Uint8Array): Promise<never> {
    throw Error('回放只读，禁止发送');
  }
  pause() {
    if (this.playing) this.remaining = Math.max(0, this.due - performance.now()) * this.speed;
    this.playing = false;
    clearTimeout(this.timer);
  }
  setSpeed(speed: (typeof speeds)[number]) {
    const resume = this.playing;
    this.pause();
    this.speed = speed;
    if (resume) this.play();
  }
  play() {
    if (this.playing || this.state !== 'connected' || !this.length) return;
    if (this.position === this.length) {
      this.cycle += this.time(this.length - 1) - this.time(0) + (this.stride ? 20 : 1);
      this.position = this.dropped = this.remaining = 0;
    }
    this.playing = true;
    this.due = performance.now() + this.remaining / this.speed;
    this.tick();
  }
  step() {
    this.pause();
    if (this.position < this.length && this.state === 'connected') this.emitGroup(1);
  }
  private tick = () => {
    if (!this.playing) return;
    // Catch up on short intervals at high speeds without monopolizing the UI.
    let budget = 64;
    while (this.position < this.length && this.due <= performance.now() && budget-- > 0) {
      this.emitGroup((this.stride ? 500 : 1) * (this.faults.coalesce ? 3 : 1));
      this.due += this.remaining / this.speed;
    }
    if (this.position === this.length) {
      this.playing = false;
      return;
    }
    this.timer = setTimeout(this.tick, Math.max(0, this.due - performance.now()));
  };
  private emitGroup(count: number) {
    const first = this.position,
      start = this.time(first);
    const parts: Uint8Array[] = [];
    let length = 0;
    for (let j = 0; j < count && this.position < this.length; j++) {
      const i = this.position++;
      if (this.faults.drop && noise(i) % 100 < 5) {
        this.dropped++;
        continue;
      }
      const source = this.bytes(i);
      const bytes = this.faults.corrupt ? source.slice() : source;
      if (this.faults.corrupt && bytes.length) {
        const index = noise(i) % bytes.length;
        bytes[index] = bytes[index]! ^ 0x01;
      }
      parts.push(bytes);
      length += bytes.length;
    }
    this.remaining = this.position < this.length ? (this.time(this.position) - start) / 1000 : 0;
    if (!length) return;
    const payload = new Uint8Array(length);
    let pos = 0;
    for (const b of parts) {
      payload.set(b, pos);
      pos += b.length;
    }
    const timestampUs = this.time(this.position - 1);
    if (!this.faults.fragment) this.receive(payload, timestampUs);
    else
      for (let i = 0; i < length;) {
        const n = Math.min(length - i, 1 + (noise(first + i) % Math.max(1, Math.ceil(length / 4))));
        this.receive(payload.subarray(i, i + n), timestampUs);
        i += n;
      }
  }
}
