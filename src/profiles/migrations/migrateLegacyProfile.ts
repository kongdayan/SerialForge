import { openThingSchema, type Channel } from '../schema/openThingSchema';
import legacyAttributes from '../legacy/deviceAttributes.json';
import legacyActions from '../legacy/deviceActions.json';

const channels: Channel[] = [
  {
    id: 'weight',
    name: '重量',
    path: 'weight.value',
    attributeId: 'weight.value',
    unit: 'g',
    color: 'cyan',
    precision: 2,
  },
  {
    id: 'temp',
    name: '温度',
    path: 'dht.temp',
    attributeId: 'temp.value',
    unit: '°C',
    color: 'amber',
    precision: 2,
  },
  {
    id: 'humi',
    name: '湿度',
    path: 'dht.humi',
    attributeId: 'humi.value',
    unit: '%RH',
    color: 'emerald',
    precision: 2,
  },
  { id: 'light', name: '光照', path: 'light', unit: 'lux', color: 'violet', precision: 1 },
];
const units: Record<string, string> = { 'wifi.rssi': 'dBm', 'sleep.threshold': 'ms', 'weight.offset': 'g' };
function common({ name, cmd }: { name: string; cmd: string }, sideEffect = false) {
  const legacyId = cmd.replace(/\s*#TODO.*$/, '').trim();
  const id = legacyId.replace(/^(cmd|attr)[:.]/, '');
  return {
    id,
    legacyId,
    name: name.trim(),
    key: id.toUpperCase().replaceAll('.', '_'),
    group: /^(wifi|server)\./.test(id)
      ? 'network'
      : id.startsWith('weight.')
        ? 'weight'
        : /^(humi|temp|rfid)\./.test(id)
          ? 'sensor'
          : 'system',
    transaction: {
      completion: sideEffect ? 'ack-only' : 'value-and-ack',
      timeoutMs: id.startsWith('wifi.') ? 8000 : 1000,
      idempotent: !sideEffect,
      retry: 0,
    },
  };
}
export function migrateLegacyProfile(attributes = legacyAttributes, actions = legacyActions) {
  return openThingSchema.parse({
    schemaVersion: 2,
    id: 'smart-scale-env-node',
    name: '智能称重与环境感知终端',
    dialect: 'at',
    eol: 'CRLF',
    encoding: 'utf-8',
    enabledDemuxers: ['ndjson', 'line-matcher', 'improv-serial'],
    channels,
    attributes: attributes.map((a, index) => {
      const base = common(a, a.cmd === 'attr:wifi.config');
      const { id } = base;
      const channel = channels.find((c) => c.attributeId === id);
      const config = a.setParams;
      const wifi = id === 'wifi.config';
      const numeric = channel || units[id] || config?.inputType === 'number';
      return {
        ...base,
        reg: index + 1,
        access: a.method,
        type: wifi ? 'composite' : numeric ? 'number' : 'string',
        unit: channel?.unit ?? units[id],
        min: config?.minValue ?? (id === 'sleep.threshold' ? 0 : undefined),
        max: config?.maxValue,
        step: config?.maxValue != null ? 0.001 : id === 'sleep.threshold' ? 1 : undefined,
        widget: config?.maxValue != null ? 'slider-input' : undefined,
        rx: channel ? { telemetry: { format: 'json', path: channel.path } } : undefined,
        fields: wifi
          ? [
              { key: 'ssid', label: 'SSID', type: 'string', required: true, maxLength: 32 },
              { key: 'pwd', label: '密码', type: 'string', required: true, secret: true, minLength: 8 },
            ]
          : undefined,
      };
    }),
    actions: actions.map((a, index) => ({ ...common(a, true), reg: attributes.length + index + 1 })),
  });
}
