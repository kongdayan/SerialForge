import { ImprovDecoder, decodeRpc, encodeImprov, encodeRpc } from '../../../features/esp/ImprovCodec';
import { crc16Modbus } from '../../protocol/checksum/crc';
import { TextCodec } from '../../protocol/encoding/textCodec';
import { smartScaleProfile as profile } from '../../../profiles/builtin/smartScaleProfile';
import type { Attribute, Action, Dialect, Operation, Value } from '../../../profiles/schema/openThingSchema';
import { TransportBase, type ITransportAdapter, type TransportConnectOptions } from '../types';

const mac = 'A0:B7:65:FE:12:04',
  ip = '192.168.31.104';
// Match complete probes only. Unrecognized AT lines still go through scale validation.
const bleAddress = '24:0A:C4:88:10:01';
const bleVersion = '+VERSION:SerialForge-Sim-BLE-v2.2';
const bleReplies = new Map<string, string>([
  ['AT', ''],
  ['+++', ''],
  ['AT...', ''],
  ['AT+VER', bleVersion],
  ['AT+VER?', bleVersion],
  ['AT+VERSION', bleVersion],
  ['AT+VERSION?', bleVersion],
  ['AT+VERS?', bleVersion],
  ['AT+GMR', 'AT version:2.2.0.0\r\nSDK version:SerialForge-Sim'],
  ['AT+ADDR?', '+ADDR:' + bleAddress],
  ['AT+ADDR', '+ADDR:' + bleAddress],
  ['AT+LADDR', '+LADDR:' + bleAddress],
  ['AT+MAC?', '+MAC:' + bleAddress],
  ['AT+MAC', '+MAC:' + bleAddress],
  ['AT+BLEADDR?', '+BLEADDR:"' + bleAddress.toLowerCase() + '"'],
  ['AT+NAME?', '+NAME:SerialForge-Sim'],
  ['AT+NAME', '+NAME:SerialForge-Sim'],
  ['AT+BLENAME?', '+BLENAME:"SerialForge-Sim"'],
  ['AT+ROLE?', '+ROLE:0'],
  ['AT+BAUD?', '+BAUD:0'],
  ['AT+UART_CUR?', '+UART_CUR:115200,8,1,0,0'],
  ['AT+UUID?', '+UUID:0xFFE0'],
  ['AT+CHAR?', '+CHAR:0xFFE1'],
  ['AT+STAT', '+STAT:0'],
  ['AT+BLESTA?', '+BLESTA:0'],
  ['AT+BLEADVSTART', ''],
  ['AT+BLEADVSTOP', ''],
  ['AT+BLESCAN=1,5', '+BLESCAN:"24:0a:c4:03:f4:d6",-58,"0201060709484D536F6674",""'],
  ['AT+BLESCAN=0', ''],
  ['AT+CWMODE?', '+CWMODE:1'],
  ['AT+CWLAP', '+CWLAP:(3,"Lab-IoT",-38,"24:0a:c4:88:10:02",6)'],
]);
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
  highSpeed = false;
  fireWater = false;
  codec = new TextCodec();
  get label() {
    return this.highSpeed ? '50 kHz JustFloat' : '100 Hz 智能称重仿真器';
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
  private bleRole = 0;
  private seq = 0;
  private lastBurst = 0;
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
    if (this.highSpeed) return;
    const text = this.codec.encoding === 'ascii' ? line.replaceAll('·', '-') : line;
    this.receive(this.codec.encode(text + '\r\n'));
  }
  async connect({ sessionEpoch = this.epoch + 1 }: TransportConnectOptions = {}) {
    if (this.state !== 'disconnected') throw Error('仿真器已连接');
    this.transition('connecting');
    this.epoch = sessionEpoch;
    this.bleRole = 0;
    this.seq = 0;
    this.transition('connected');
    if (this.highSpeed) {
      this.lastBurst = performance.now();
      this.timer = setInterval(() => this.burst(), 10);
      return;
    }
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
      data.setFloat32(i, 500 + 100 * Math.sin(t * 2 * Math.PI * 5), true);
      data.setFloat32(i + 4, 25 + Math.sin(t * 2 * Math.PI * 13), true);
      data.setFloat32(i + 8, (t * 3) % 1 < 0.5 ? 45 : 65, true);
      data.setFloat32(i + 12, 400 + 100 * ((t * 7) % 1), true);
      data.setFloat32(i + 16, Infinity, true);
    }
    this.receive(bytes);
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
    if (this.fireWater) return this.send('scale: ' + [value, temp, humi, light].join(', '));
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
  private handle(line: string, binary?: Command) {
    const init = /^AT\+BLEINIT=([012])$/.exec(line);
    if (init) {
      this.bleRole = Number(init[1]);
      return this.send('OK');
    }
    const reply = line === 'AT+BLEINIT?' ? '+BLEINIT:' + this.bleRole : bleReplies.get(line);
    if (reply !== undefined) {
      if (reply) this.send(reply);
      return this.send('OK');
    }
    let command: Command | undefined;
    try {
      command = binary ?? decode(line);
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
  private provisioned = false;
  private handleImprov(payload: Uint8Array) {
    const send = (type: number, bytes: Uint8Array) => this.receive(encodeImprov(type, bytes));
    const state = (n: number) => send(1, Uint8Array.of(n));
    const error = (n: number) => send(2, Uint8Array.of(n));
    const result = (cmd: number, ...fields: string[]) => send(4, encodeRpc(cmd, fields));
    const decoder = new ImprovDecoder();
    for (const b of payload)
      decoder.push(
        b,
        () => {},
        (packet) => {
          if (packet?.type !== 3) return error(1);
          try {
            const { command, fields } = decodeRpc(packet.payload);
            error(0);
            switch (command) {
              case 1:
                if (!fields[0] || fields.length !== 2) return error(3);
                state(3);
                this.values['wifi.config'] = { ssid: fields[0] };
                this.values['wifi.ip'] = ip;
                this.provisioned = true;
                state(4);
                return result(1, 'http://' + ip + '/');
              case 2:
                state(this.provisioned ? 4 : 2);
                if (this.provisioned) result(1, 'http://' + ip + '/');
                return;
              case 3:
                return result(3, 'SerialForge', '2.0', 'ESP32-S3', 'Smart Scale');
              case 4:
                result(4, 'Lab-IoT', '-38', 'YES');
                result(4, 'Factory-2G', '-55', 'YES');
                result(4, 'Guest', '-74', 'NO');
                return result(4);
              default:
                error(2);
            }
          } catch {
            error(1);
          }
        },
      );
  }
  async write(payload: Uint8Array, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (this.state !== 'connected') throw Error('仿真器未连接');
    if (this.highSpeed) throw Error('JustFloat 压测仅接收');
    if (new TextDecoder().decode(payload.subarray(0, 6)) === 'IMPROV') return this.handleImprov(payload);
    if (payload[0] === 0xaa && payload[1] === 0x55) {
      const body = payload.subarray(0, -2);
      const item = items.find((i) => i.reg === ((payload[3]! << 8) | payload[4]!));
      const op = ([undefined, 'get', 'set', 'exec'] as const)[payload[2]!];
      if (
        !op ||
        !item ||
        body.length < 5 ||
        (op !== 'set' && body.length !== 5) ||
        !crc16Modbus(body).every((b, i) => payload[body.length + i] === b)
      ) {
        this.send('ERROR:Invalid frame or CRC');
        return;
      }
      const value = op === 'set' ? parseValue(new TextDecoder().decode(body.subarray(5))) : undefined;
      this.handle('', { dialect: 'hex', key: item.id, op, value });
      return;
    }
    const text = this.codec.decode(payload, false);
    for (const line of text.split(/[\r\n\0]+/)) if (line.trim()) this.handle(line.trim());
  }
}
