import { smartScaleProfile as profile } from '../../../profiles/builtin/smartScaleProfile';
import type { Attribute, Action, Dialect, Operation, Value } from '../../../profiles/schema/openThingSchema';
import { TransportBase, type ITransportAdapter, type TransportConnectOptions } from '../types';

const encoder = new TextEncoder();
const mac = 'A0:B7:65:FE:12:04',
  ip = '192.168.31.104';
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
  if (arg && /^(wifi[_.]config|cwjap)$/i.test(key) && dialect !== 'kv') {
    const parts = arg.match(/"(?:[^"\\]|\\.)*"|[^\s,]+/g);
    if (parts?.length === 2) value = { ssid: JSON.parse(parts[0]!), pwd: JSON.parse(parts[1]!) };
  }
  return { dialect, key, op, value };
}
export class SmartScaleSimulatorTransport extends TransportBase implements ITransportAdapter {
  readonly id = 'scale';
  readonly kind = 'simulator';
  readonly label = '100 Hz 智能称重仿真器';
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
  private mass = 0;
  private velocity = 0;
  private tare = 0;
  loadGrams = 0;
  private values: Record<string, Value> = {
    'weight.scale': 1,
    'weight.offset': 0,
    'weight.value': 0,
    'temp.value': 24.8,
    'humi.value': 52,
    'rfid.inventory': 'E2 00 34 12 01 9F',
    'sys.cpuid': 'ESP32-S3 · A0B765FE1204',
    'wifi.mac': mac,
    'wifi.ip': ip,
    'wifi.config': { ssid: 'Lab-IoT-5G' },
    'wifi.rssi': -48,
    'server.ip': '192.168.31.10',
    'server.name': 'mqtt.lab.local',
    'sys.loglevel': 'INFO',
    'sleep.threshold': 60000,
  };
  private send(line: string) {
    this.receive(encoder.encode(line + '\r\n'));
  }
  async connect({ sessionEpoch = this.epoch + 1 }: TransportConnectOptions = {}) {
    if (this.state !== 'disconnected') throw Error('仿真器已连接');
    this.transition('connecting');
    this.epoch = sessionEpoch;
    this.seq = 0;
    this.transition('connected');
    this.send('device/' + mac);
    this.send(
      'Connecting to WiFi (ssid=' + (this.values['wifi.config'] as { ssid: string }).ssid + ', pwd=********)',
    );
    this.send('Connected to ' + this.values['wifi.ip']);
    this.timer = setInterval(() => this.sample(), 10);
  }
  async disconnect() {
    this.transition('closing');
    clearInterval(this.timer);
    this.transition('disconnected');
  }
  injectTestLoad(grams: number) {
    if (!Number.isFinite(grams)) throw Error('无效载荷');
    this.loadGrams = Math.max(0, this.loadGrams + grams);
    this.send('Load cell · ' + this.loadGrams + ' g');
  }
  private sample() {
    // Semi-implicit Euler, 10 ms per step, underdamped load cell.
    this.velocity += (400 * (this.loadGrams - this.mass) - 8 * this.velocity) * 0.01;
    this.mass += this.velocity * 0.01;
    const t = ++this.seq / 100;
    const sin = Math.sin;
    const value = round(
      (this.mass - this.tare) * Number(this.values['weight.scale']) +
        Number(this.values['weight.offset']) +
        0.045 * sin(8 * t) +
        0.028 * sin(51 * t) +
        0.04 * (Math.random() - 0.5),
    );
    const temp = round(24.6 + 0.32 * sin(1.6 * t) + 0.07 * sin(4 * t) + 0.02 * Math.random());
    const humi = round(51.8 + 1.4 * sin(2.2 * t + 0.3) + 0.22 * sin(7 * t) + 0.06 * Math.random());
    const light = round(438 + 58 * sin(3 * t) + 15 * sin(10 * t) + 6 * Math.random());
    Object.assign(this.values, { 'weight.value': value, 'temp.value': temp, 'humi.value': humi });
    this.send(
      JSON.stringify({
        seq: this.seq,
        ts_us: this.seq * 10000,
        light,
        dht: { temp, humi },
        weight: { value },
      }),
    );
  }
  private execute(id: string) {
    switch (id) {
      case 'weight.tare':
        this.tare = this.loadGrams;
        this.values['weight.offset'] = 0;
        this.send('weight.offset=0');
        break;
      case 'weight.calib': {
        const net = this.loadGrams - this.tare;
        if (net <= 0) throw Error('Place a calibration weight');
        this.values['weight.scale'] = round(500 / net);
        this.send('weight.scale=' + this.values['weight.scale']);
        break;
      }
      case 'sleep.adjust':
        this.values['sleep.threshold'] = 30000;
        this.send('sleep.threshold=30000');
        break;
      case 'wifi.conn':
        this.values['wifi.ip'] = ip;
        this.send('Connected to ' + ip);
        break;
      case 'wifi.disconn':
        this.values['wifi.ip'] = '0.0.0.0';
        this.send('wifi.ip=0.0.0.0');
        break;
    }
  }
  private handle(line: string) {
    if (line === 'AT') {
      this.send('OK');
      return;
    }
    let command: Command | undefined;
    try {
      command = decode(line);
      const { op, key, dialect, seq, value } = command;
      const item = items.find(
        (i) =>
          i.key === key || i.id === key || i.legacyId === key || (key === 'CWJAP' && i.id === 'wifi.config'),
      );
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
          } else if (item.type === 'composite') {
            if (
              !value ||
              typeof value !== 'object' ||
              typeof value.ssid !== 'string' ||
              typeof value.pwd !== 'string' ||
              value.pwd.length < 8
            )
              throw Error('Invalid credentials');
            this.values[id] = { ssid: value.ssid };
          } else if (typeof value === 'string') this.values[id] = value;
          else throw Error('Invalid string');
        }
      } else if (op === 'exec') this.execute(id);
      else throw Error('Expected action');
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
    const text = new TextDecoder().decode(payload);
    for (const line of text.split(/[\r\n\0]+/)) if (line.trim()) this.handle(line.trim());
  }
}
