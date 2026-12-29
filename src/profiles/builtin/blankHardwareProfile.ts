import { openThingSchema } from '../schema/openThingSchema';

export function createBlankHardwareProfile() {
  return openThingSchema.parse({
    schemaVersion: 2,
    version: '1.0.0',
    id: 'custom-uart',
    name: '未命名串口设备',
    dialect: 'at',
    encoding: 'utf-8',
    eol: 'CRLF',
    enabledDemuxers: ['ndjson', 'line-matcher'],
    justFloatChannels: 4,
    attributes: [],
    actions: [],
    channels: ['cyan', 'emerald', 'amber', 'vermilion'].map((color, i) => ({
      id: 'ch' + (i + 1),
      path: 'ch' + (i + 1),
      name: '通道 ' + (i + 1),
      unit: '',
      precision: 2,
      color,
    })),
  });
}
