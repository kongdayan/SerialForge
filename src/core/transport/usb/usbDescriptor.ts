export interface UsbInterfaceChoice {
  number: number;
  alternate: number;
}
export interface UsbDescriptor {
  control: UsbInterfaceChoice;
  data: UsbInterfaceChoice;
  inEndpoint: number;
  outEndpoint: number;
  inPacketSize: number;
  outPacketSize: number;
  cdc: boolean;
}

export function resolveUsbDescriptor(
  device: USBDevice,
  mode: 'auto' | 'cdc' | 'vendor' = 'auto',
): UsbDescriptor {
  const interfaces = device.configuration?.interfaces;
  if (!interfaces) throw Error('USB 设备未配置');
  const choices = interfaces.flatMap((i) =>
    i.alternates.map((alt) => ({
      alt,
      choice: { number: i.interfaceNumber, alternate: alt.alternateSetting },
    })),
  );
  const controls = choices.filter(({ alt }) => alt.interfaceClass === 2);
  const candidates: UsbDescriptor[] = [];
  for (const { alt, choice } of choices) {
    const input = alt.endpoints.find((e) => e.type === 'bulk' && e.direction === 'in');
    const output = alt.endpoints.find((e) => e.type === 'bulk' && e.direction === 'out');
    if (!input?.packetSize || !output?.packetSize) continue;
    const cdc = alt.interfaceClass === 0x0a;
    if (!cdc && alt.interfaceClass !== 0xff) continue;
    // WebUSB does not expose CDC union descriptors. Prefer an adjacent pair,
    // accepting a non-adjacent control only when there is no ambiguity.
    const control = cdc
      ? (
          controls.find((c) => c.choice.number === choice.number - 1) ??
          (controls.length === 1 ? controls[0] : undefined)
        )?.choice
      : choice;
    if (!control || (cdc && control.number === choice.number)) continue;
    candidates.push({
      control,
      data: choice,
      cdc,
      inEndpoint: input.endpointNumber,
      outEndpoint: output.endpointNumber,
      inPacketSize: input.packetSize,
      outPacketSize: output.packetSize,
    });
  }
  const pair =
    candidates.find((c) => c.cdc === (mode !== 'vendor')) ?? (mode === 'auto' ? candidates[0] : undefined);
  if (!pair) throw Error('缺少匹配的 USB UART 接口或 Bulk IN / OUT 端点');
  return pair;
}
