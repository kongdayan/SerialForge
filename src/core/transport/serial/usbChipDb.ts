const chips: Record<string, string> = {
  '1a86:7523': 'CH340',
  '1a86:5523': 'CH341',
  '1a86:55d3': 'CH343',
  '1a86:55d4': 'CH9102',
  '10c4:ea60': 'CP2102',
  '0403:6001': 'FT232R',
  '303a:1001': 'USB JTAG/CDC Serial',
  '0483:5740': 'STM32 VCP',
  '2e8a:0005': 'RP2040',
  '2e8a:000a': 'RP2040',
  '1366:0101': 'J-Link',
  '1366:0105': 'J-Link',
  '0d28:0204': 'DAPLink',
};
export function lookupUsbChip(vid?: number, pid?: number) {
  if (vid == null || pid == null) return 'Web Serial';
  const code = [vid, pid].map((n) => n.toString(16).padStart(4, '0')).join(':');
  return (chips[code] ?? 'USB Serial') + ' · ' + code.toUpperCase();
}
