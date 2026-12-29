import { openThingSchema } from '../schema/openThingSchema';

const query = { completion: 'value-and-ack', timeoutMs: 1000, idempotent: true, retry: 0 };
const action = { completion: 'ack-only', timeoutMs: 1000, idempotent: false, retry: 0 };

export const genericSerialProfile = openThingSchema.parse({
  schemaVersion: 2,
  id: 'generic-uart',
  name: '通用串口设备模板',
  version: '2.0.0',
  dialect: 'at',
  eol: 'CRLF',
  encoding: 'utf-8',
  enabledDemuxers: ['ndjson', 'line-matcher'],
  justFloatChannels: 4,
  channels: [
    { id: 'ch1', name: '通道 1', path: 'ch1', attributeId: 'ch1.value', unit: 'V', precision: 2, color: 'cyan' },
    { id: 'ch2', name: '通道 2', path: 'ch2', attributeId: 'ch2.value', unit: 'mA', precision: 2, color: 'emerald' },
    { id: 'ch3', name: '通道 3', path: 'ch3', unit: '', precision: 2, color: 'amber' },
    { id: 'ch4', name: '通道 4', path: 'ch4', unit: '', precision: 1, color: 'vermilion' },
  ],
  attributes: [
    {
      id: 'ch1.value', name: '通道1采样', key: 'CH1_VAL', legacyId: 'ch1_val', reg: 1,
      group: 'channel', type: 'number', unit: 'V', access: ['get'], transaction: query,
    },
    {
      id: 'ch1.gain', name: '通道1增益', key: 'CH1_GAIN', legacyId: 'ch1_gain', reg: 2,
      group: 'channel', type: 'number', min: 0.01, max: 100, step: 0.01,
      access: ['get', 'set'], transaction: query,
    },
    {
      id: 'ch1.limit', name: '通道1报警上限', key: 'CH1_LIMIT', legacyId: 'ch1_limit', reg: 3,
      group: 'channel', type: 'number', min: -10000, max: 10000, step: 1, unit: 'V',
      access: ['get', 'set'], transaction: query,
    },
    {
      id: 'ch2.value', name: '通道2采样', key: 'CH2_VAL', legacyId: 'ch2_val', reg: 4,
      group: 'channel', type: 'number', unit: 'mA', access: ['get'], transaction: query,
    },
    {
      id: 'uart.period', name: '上报周期', key: 'PERIOD', legacyId: 'period', reg: 5,
      group: 'uart', type: 'number', unit: 'ms', min: 10, max: 10000, step: 10,
      widget: 'slider-input', access: ['get', 'set'], transaction: query,
    },
    {
      id: 'net.ip', name: '节点地址', key: 'NET_IP', legacyId: 'net_ip', reg: 6,
      group: 'network', type: 'string', access: ['get', 'set'], transaction: query,
      rx: { unsolicited: 'Connected to {{ipv4:value}}' },
    },
    {
      id: 'net.auth', name: '链路鉴权', key: 'NET_AUTH', legacyId: 'net_auth', reg: 7,
      group: 'network', type: 'composite', access: ['get', 'set'], transaction: query,
      fields: [
        { key: 'node', label: '节点ID', type: 'string', required: true },
        { key: 'token', label: '访问密钥', type: 'string', secret: true, minLength: 8, maxLength: 64, required: true },
      ],
    },
    {
      id: 'sys.ver', name: '固件版本', key: 'VER', legacyId: 'ver', reg: 8,
      group: 'system', type: 'string', access: ['get'], transaction: query,
    },
  ],
  actions: [
    {
      id: 'sys.ping', name: '连通自检', key: 'PING', legacyId: 'ping', reg: 16,
      group: 'system', transaction: action,
    },
    {
      id: 'sys.reset', name: '设备软复位', key: 'RESET', legacyId: 'reset', reg: 17,
      group: 'system', transaction: action,
    },
  ],
});
