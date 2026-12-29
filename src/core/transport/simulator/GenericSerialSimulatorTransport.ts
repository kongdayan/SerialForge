import { crc16Modbus } from '../../protocol/checksum/crc';
import { TextCodec } from '../../protocol/encoding/textCodec';
import { genericSerialProfile as profile } from '../../../profiles/builtin/genericSerialProfile';
import type { Attribute, Action, Dialect, Operation, Value } from '../../../profiles/schema/openThingSchema';
import { TransportBase, type ITransportAdapter, type TransportConnectOptions } from '../types';

const address = '00:1A:2B:3C:4D:5E';
const bleVersion = '+VERSION:SerialForge-Sim-BLE-v2.3';
const bleReplies = new Map<string, string>([
  ['AT', ''],
  ['+++', ''],
  ['AT...', ''],
  ['AT+VER', bleVersion],
  ['AT+VERSION', bleVersion],
  ['AT+VERSION?', bleVersion],
  ['AT+VERS?', bleVersion],
  ['AT+ADDR?', '+ADDR:' + address],
  ['AT+ADDR', '+ADDR:' + address],
  ['AT+LADDR', '+LADDR:' + address],
  ['AT+MAC?', '+MAC:' + address],
  ['AT+MAC', '+MAC:' + address],
  ['AT+BLEADDR', '+BLEADDR:' + address],
  ['AT+NAME?', '+NAME:SerialForge-Sim'],
  ['AT+NAME', '+NAME:SerialForge-Sim'],
  ['AT+ROLE?', '+ROLE:0'],
  ['AT+BAUD?', '+BAUD:0'],
  ['AT+UUID?', '+UUID:0xFFE0'],
  ['AT+CHAR?', '+CHAR:0xFFE1'],
  ['AT+STAT', '+STAT:0'],
  ['AT+BLESTA?', '+BLESTA:0'],
]);

function defaults(): Record<string, Value> {
  return {
    'ch1.value': 0,
    'ch1.gain': 1,
    'ch1.limit': 5,
    'ch2.value': 12,
    'uart.period': 10,
    'net.ip': '192.168.1.100',
    'net.auth': { node: 'gateway-01' },
    'sys.ver': 'SerialForge-Sim-v2.3',
  };
}

const items: (Attribute | Action)[] = [...profile.attributes, ...profile.actions];
const round = (n: number) => Math.round(n * 100) / 100;
interface Command {
  dialect: Dialect;
  op: Operation;
  key: string;
  value?: Value;
  seq?: number;
}
function parseValue(s: string): Value {
  try {
    return JSON.parse(s);
  } catch {
    return s;
  }
}
function decode(line: string): Command {
  if (line.startsWith('{')) {
    const { op, id, value, seq } = JSON.parse(line);
    return { dialect: 'ndjson', op, key: id, value, seq };
  }
  const cli = /^(get|set|exec)\s+(\S+)(?:\s+(.*))?$/i.exec(line);
  const at = /^AT\+/i.test(line);
  const dialect = cli ? 'cli' : at ? 'at' : 'kv';
  const kv = /^([^?=]+)(?:([?=])(.*))?$/.exec(at ? line.slice(3) : line);
  const key = cli?.[2] ?? kv?.[1] ?? '';
  const op = cli
    ? (cli[1]!.toLowerCase() as Operation)
    : kv?.[2] === '?'
      ? 'get'
      : kv?.[2] === '='
        ? 'set'
        : 'exec';
  const arg = cli?.[3] ?? kv?.[3];
  let value = arg != null ? parseValue(arg) : undefined;
  if (arg && (key === 'NET_AUTH' || key === 'net.auth') && dialect !== 'kv') {
    // AT separates quoted fields with a comma, CLI with whitespace.
    const pair = dialect === 'at'
      ? /^("(?:[^"\\]|\\.)*")\s*,\s*("(?:[^"\\]|\\.)*")$/.exec(arg)
      : /^("(?:[^"\\]|\\.)*")\s+("(?:[^"\\]|\\.)*")$/.exec(arg);
    if (!pair) throw Error('Invalid fields');
    value = { node: JSON.parse(pair[1]!), token: JSON.parse(pair[2]!) };
  }
  return { dialect, key, op, value };
}
export class GenericSerialSimulatorTransport extends TransportBase implements ITransportAdapter {
  readonly id = 'generic-uart';
  readonly kind = 'simulator';
  highSpeed = false;
  fireWater = false;
  codec = new TextCodec();
  get label() {
    return this.highSpeed ? '50 kHz JustFloat' : '100 Hz 通用串口仿真源';
  }
  readonly capabilities = {
    baudChangeMode: 'unsupported',
    canControlSignals: false,
    canReadSignals: false,
    supportsRawBinary: true,
    configuredChunkBytes: null,
    verifiedChunkBytes: null,
    negotiatedMtu: null,
  } as const;
  private timer?: ReturnType<typeof setInterval>;
  private seq = 0;
  private elapsedMs = 0;
  private lastBurst = 0;
  private step = 0;
  private values = defaults();

  private send(line: string) {
    this.receive(this.codec.encode(line + '\r\n'));
  }
  private schedule() {
    clearInterval(this.timer);
    const period = Number(this.values['uart.period']);
    this.timer = setInterval(() => this.sample(period), period);
  }
  async connect({ sessionEpoch = this.epoch + 1 }: TransportConnectOptions = {}) {
    if (this.state !== 'disconnected') throw Error('仿真器已连接');
    this.transition('connecting');
    this.epoch = sessionEpoch;
    this.seq = this.elapsedMs = this.step = 0;
    this.values = defaults();
    this.transition('connected');
    if (this.highSpeed) {
      this.lastBurst = performance.now();
      this.timer = setInterval(() => this.burst(), 10);
      return;
    }
    this.send('device/' + address);
    this.send('Auth node=gateway-01, token=********');
    this.send('Connected to ' + this.values['net.ip']);
    this.schedule();
  }
  async disconnect() {
    this.transition('closing');
    clearInterval(this.timer);
    this.transition('disconnected');
  }
  injectStepPulse(delta = 5) {
    if (!Number.isFinite(delta)) throw Error('无效阶跃幅度');
    this.step += delta;
  }
  private burst() {
    // Account for timer jitter without replaying minutes of data after a suspended tab.
    const now = performance.now();
    const due = Math.floor((now - this.lastBurst) * 50);
    if (due < 1) return;
    this.lastBurst += due / 50;
    const bytes = new Uint8Array(Math.min(5000, due) * 20),
      data = new DataView(bytes.buffer);
    for (let i = 0; i < bytes.length; i += 20) {
      const t = this.seq++ / 50000;
      data.setFloat32(i, this.step + Math.sin(t * 2 * Math.PI * 5), true);
      data.setFloat32(i + 4, 12 + 4 * Math.sin(t * 2 * Math.PI * 13), true);
      data.setFloat32(i + 8, (t * 3) % 1 < 0.5 ? -1 : 1, true);
      data.setFloat32(i + 12, 10 * ((t * 7) % 1), true);
      data.setFloat32(i + 16, Infinity, true);
    }
    this.receive(bytes);
  }
  private sample(period: number) {
    this.elapsedMs += period;
    const t = this.elapsedMs / 1000;
    const ch1 = round((this.step + Math.sin(2 * Math.PI * t)) * Number(this.values['ch1.gain']));
    const ch2 = round(12 + 4 * Math.sin(6 * Math.PI * t));
    const ch3 = (t * 2) % 1 < 0.5 ? -1 : 1;
    const ch4 = round(10 * (t % 1));
    this.values['ch1.value'] = ch1;
    this.values['ch2.value'] = ch2;
    this.seq++;
    this.send(
      this.fireWater
        ? 'ch: ' + [ch1, ch2, ch3, ch4].join(', ')
        : JSON.stringify({ seq: this.seq, ts_us: this.elapsedMs * 1000, ch1, ch2, ch3, ch4 }),
    );
  }
  private handle(line: string, binary?: Command) {
    // AT+VER? uses the profile's VER query so the reply also completes sys.ver.
    const reply = bleReplies.get(line);
    if (reply !== undefined) {
      if (reply) this.send(reply);
      return this.send('OK');
    }
    let command: Command | undefined;
    try {
      command = binary ?? decode(line);
      const { op, key, dialect, seq, value } = command;
      const item = items.find((i) => i.key === key || i.id === key || i.legacyId === key);
      if (!item) throw Error('Unknown command');
      const { id } = item;
      if ('access' in item) {
        if (op === 'exec' || !item.access.includes(op)) throw Error('Unsupported operation');
        if (op === 'set') {
          if (item.type === 'number') {
            if (
              typeof value !== 'number' ||
              !Number.isFinite(value) ||
              value < (item.min ?? -Infinity) ||
              value > (item.max ?? Infinity)
            )
              throw Error('Out of range');
            this.values[id] = value;
            if (id === 'uart.period') this.schedule();
          } else if (item.type === 'composite') {
            if (
              !value ||
              typeof value !== 'object' ||
              typeof value.node !== 'string' ||
              !value.node ||
              typeof value.token !== 'string' ||
              value.token.length < 8 ||
              value.token.length > 64 ||
              /[\r\n\0]/.test(value.node + value.token)
            )
              throw Error('Invalid credentials');
            this.values[id] = { node: value.node };
          } else if (typeof value === 'string' && value && !/[\r\n\0]/.test(value)) this.values[id] = value;
          else throw Error('Invalid string');
        }
      } else if (op !== 'exec') throw Error('Expected action');
      else if (id === 'sys.reset') {
        this.step = 0;
        this.values = defaults();
        this.schedule();
      }
      const reported = this.values[id];
      if (dialect === 'ndjson') this.send(JSON.stringify({ seq, id, ok: true, value: reported }));
      else {
        if (reported !== undefined)
          this.send((dialect === 'at' ? '+' + item.key + ':' : id + '=') + JSON.stringify(reported));
        this.send('OK');
      }
    } catch {
      this.send(
        command?.dialect === 'ndjson'
          ? JSON.stringify({ seq: command.seq, id: command.key, error: 'Invalid command' })
          : 'ERROR:Invalid command or parameter',
      );
    }
  }
  async write(payload: Uint8Array, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.state !== 'connected') throw Error('仿真器未连接');
    if (this.highSpeed) throw Error('JustFloat 压测仅接收');
    if (payload[0] === 0xaa && payload[1] === 0x55) {
      const body = payload.subarray(0, -2);
      const item = items.find((i) => i.reg === ((payload[3]! << 8) | payload[4]!));
      const op = ([undefined, 'get', 'set', 'exec'] as const)[payload[2]!];
      if (!op || !item || body.length < 5 || (op !== 'set' && body.length !== 5))
        return this.send('ERROR:Invalid frame');
      if (!crc16Modbus(body).every((b, i) => payload[body.length + i] === b))
        return this.send('ERROR:Invalid CRC');
      const value = op === 'set' ? parseValue(new TextDecoder().decode(body.subarray(5))) : undefined;
      this.handle('', { dialect: 'hex', key: item.id, op, value });
      return;
    }
    const text = this.codec.decode(payload, false);
    for (const line of text.split(/[\r\n\0]+/)) if (line.trim()) this.handle(line.trim());
  }
}
