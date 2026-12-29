import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../../src/app/App';
import {
  CustomExtractorEngine,
  defaultRules,
  type BinaryType,
  type ExtractorRule,
} from '../../src/core/extractor/CustomExtractorEngine';
import { compileManual } from '../../src/core/protocol/template/ProtocolTemplateEngine';
import { parseHexBytes } from '../../src/core/protocol/hex';
import { select, sessions, useBench } from '../../src/stores/workbench';
import * as files from '../../src/features/files';
import { genericSerialProfile } from '../../src/profiles/builtin/genericSerialProfile';

describe('custom measurement engine', () => {
  it('scales before limits and computes online statistics without retaining samples', () => {
    const e = new CustomExtractorEngine([
      {
        id: 'a',
        name: 'ADC',
        mode: 'prefix',
        prefix: 'TEMP=',
        scale: 0.01,
        offset: -40,
        lowAlarm: 0,
        highAlarm: 20,
      },
    ]);
    const p = e.points.get('a')!;
    e.processLine('TEMP= 3000mV');
    expect(p.stats).toMatchObject({ value: -10, status: '超下限' });
    e.processLine('TEMP=6000');
    expect(p.stats.status).toBe('正常');
    e.processLine('TEMP=7000');
    e.processLine('not a value');
    expect(p.stats).toMatchObject({ value: 30, min: -10, max: 30, avg: 40 / 3, count: 3, status: '超上限' });
    expect(p.trace).toBeUndefined();
    e.reset();
    expect(p.stats).toEqual({ count: 0, numericCount: 0, status: '等待' });
  });
  it('matches nested JSON, all delimiters, text, typed templates and bounded capture groups', () => {
    const e = new CustomExtractorEngine([
      { id: 'a', name: 'A', mode: 'json-path', path: 'data.ch1' },
      { id: 'b', name: 'B', mode: 'prefix', prefix: 'MODE=' },
      { id: 'c', name: 'C', mode: 'pattern', pattern: 'Connected to {{ipv4:value}}' },
      { id: 'd', name: 'D', mode: 'pattern', pattern: 'V=(.+)', regex: true },
    ]);
    for (const s of [
      '{"data":{"ch1":-0.2}}',
      '{',
      'MODE=READY,',
      'Connected to 10.2.3.4',
      'V=+3.2e1',
      'V=' + '1'.repeat(4095),
    ])
      e.processLine(s);
    expect([...e.points.values()].map((p) => [p.stats.value, p.stats.count])).toEqual([
      [-0.2, 1],
      ['READY', 1],
      ['10.2.3.4', 1],
      [32, 1],
    ]);
    for (const delimiter of [',', ';', 'whitespace'] as const) {
      e.set({ id: 'e', name: 'E', mode: 'csv-column', colIndex: 2, delimiter });
      e.processLine(['10', ' 25.4', '60'].join(delimiter === 'whitespace' ? '  \t' : delimiter));
      expect(e.points.get('e')!.stats.value).toBe(25.4);
    }
    expect(() =>
      e.set({ id: 'bad', name: 'bad', mode: 'csv-column', colIndex: 33, delimiter: ',' }),
    ).toThrow();
    expect(() => e.set({ id: 'bad', name: 'bad', mode: 'pattern', pattern: '(.+)+', regex: true })).toThrow();
  });
  it.each<[BinaryType, string, number]>([
    ['u8', 'FE', 254],
    ['i8', 'FE', -2],
    ['u16le', '02 01', 258],
    ['u16be', '01 02', 258],
    ['i16le', 'FE FF', -2],
    ['i16be', 'FF FE', -2],
    ['u32le', 'FF FF FF FF', 4294967295],
    ['i32le', 'FE FF FF FF', -2],
    ['f32le', '00 00 C0 3F', 1.5],
    ['f32be', '3F C0 00 00', 1.5],
  ])('decodes %s at the correct byte order across reads and combined frames', (dataType, payload, raw) => {
    const r: ExtractorRule = {
      id: 'bin',
      name: 'bin',
      mode: 'binary-offset',
      header: 'AA 55',
      byteOffset: 2,
      dataType,
      scale: 2,
      offset: -1,
      plotInScope: true,
    };
    const e = new CustomExtractorEngine([r]);
    e.processBytes(parseHexBytes('12 34 AA'));
    expect(e.points.get('bin')!.stats.count).toBe(0);
    e.processBytes(parseHexBytes('55 ' + payload + ' AA 55 ' + payload), 123, 11);
    const point = e.points.get('bin')!;
    expect(point.stats).toMatchObject({ value: 2 * raw - 1, count: 2 });
    expect(point.trace!.frameId(1)).toBe(11);
    e.set({ ...r, header: '', byteOffset: 0 });
    e.processBytes(parseHexBytes(payload));
    expect(e.points.get('bin')!.stats.value).toBe(2 * raw - 1);
  });
  it('appends checksums before EOL even when the checksum is the EOL byte', () => {
    for (const [kind, suffix] of Object.entries({
      modbus: '37 4B',
      ccitt: '29 B1',
      crc8: 'F4',
      xor: '31',
      sum8: 'DD',
    }) as [Parameters<typeof compileManual>[4], string][]) {
      expect(compileManual('123456789', 'ASCII', 'CRLF', 'ascii', kind).hexPreview).toBe(
        '31 32 33 34 35 36 37 38 39 ' + suffix + ' 0D 0A',
      );
    }
    expect(compileManual('01 09', 'HEX', 'LF', 'utf-8', 'sum8').hexPreview).toBe('01 09 0A 0A');
  });
});

const runtime = sessions.simulator;
const change = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
describe('industrial assistant', () => {
  beforeEach(async () => {
    localStorage.clear();
    vi.useFakeTimers();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    vi.spyOn(files, 'download').mockImplementation(() => {});
    useBench.setState(useBench.getInitialState(), true);
    runtime.extractor.points.clear();
    defaultRules.forEach((r) => runtime.extractor.set(r));
    runtime.configure(genericSerialProfile);
    runtime.resetByteCounts();
    runtime.clearLogs();
    select();
    await runtime.connect();
    render(<App />);
  });
  afterEach(async () => {
    cleanup();
    await runtime.disconnect();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });
  it('previews binary values and refuses invalid offsets and reversed alarm bounds', () => {
    tab('实时数据解析');
    change('提取模式', 'binary-offset');
    change('测点名称', '电压');
    change('测试报文', 'AA 55 E8 03');
    change('倍率 ×', '0.01');
    change('工程偏移 +', '-1');
    change('单位', 'V');
    expect(screen.getByText('解析预览 9.00 V')).toBeTruthy();
    const add = screen.getByRole('button', { name: '添加测点' }) as HTMLButtonElement;
    change('字节偏移', '1025');
    expect(add.disabled).toBe(true);
    change('字节偏移', '2');
    change('报警下限', '5');
    change('报警上限', '2');
    expect(add.disabled).toBe(true);
    change('报警上限', '10');
    expect(add.disabled).toBe(false);
  });
  it('bounds the custom plot while keeping statistics for every decoded JustFloat frame', async () => {
    await act(() => runtime.disconnect());
    runtime.configure({ ...genericSerialProfile, enabledDemuxers: ['justfloat'], justFloatChannels: 4 });
    runtime.extractor.set({
      id: 'float',
      name: '传感器',
      mode: 'binary-offset',
      byteOffset: 0,
      dataType: 'f32le',
      plotInScope: true,
    });
    runtime.resetByteCounts();
    await act(() => runtime.connect());
    await advance(100);
    const { stats, trace } = runtime.extractor.points.get('float')!;
    expect(runtime.rxBytes).toBe(100000);
    expect(stats.count).toBe(5000);
    expect(trace!.length).toBe(2048);
    expect(trace!.get(4999, 0)).toBe(runtime.ring.get(4999, 0));
    expect(trace!.time(4999)).toBe(runtime.ring.time(4999));
    expect(runtime.logs.view('telemetry').length).toBe(10);
    await act(() => runtime.disconnect());
    runtime.configure(genericSerialProfile);
  });
  it('skips busy cycles and cancels the pending manual job when stopped', async () => {
    const write = vi.spyOn(runtime.transport, 'write');
    const packet = () => compileManual('AT', 'ASCII', 'CRLF');
    expect(() => runtime.startCycle(9, packet)).toThrow();
    expect(() => runtime.startCycle(60001, packet)).toThrow();
    const original = runtime.interFrameDelayMs;
    try {
      runtime.interFrameDelayMs = 200;
      runtime.startCycle(10, packet);
      await advance(100);
      expect(write).toHaveBeenCalledTimes(1);
      expect(runtime.metrics.txQueueDepth).toBe(1);
      runtime.stopCycle();
      await advance(300);
      expect(write).toHaveBeenCalledTimes(1);
      expect(runtime.metrics.txQueueDepth).toBe(0);
    } finally {
      runtime.interFrameDelayMs = original;
    }
  });
  it('counts raw transfers and exact successful writes, previews the sent CRC and clears both counters', async () => {
    const write = vi.spyOn(runtime.transport, 'write');
    const rx = runtime.rxBytes;
    expect(rx).toBeGreaterThan(0);
    expect(screen.getByLabelText('RX 累计字节').textContent).toBe(String(rx));
    runtime.extractor.set({
      name: 'Bin',
      id: 'bin',
      mode: 'binary-offset',
      header: 'AA 55',
      byteOffset: 2,
      dataType: 'u16le',
    });
    const receive = (bytes: Uint8Array) =>
      (runtime.transport as unknown as { receive: (data: Uint8Array) => void }).receive(bytes);
    receive(parseHexBytes('AA 55 00 0A'));
    expect(runtime.rxBytes).toBe(rx + 4);
    expect(runtime.extractor.points.get('bin')!.stats.value).toBe(2560);
    change('发送模式', 'HEX');
    change('手动发送', 'AA 55 01 00 01');
    change('附加校验', 'modbus');
    expect(screen.getByRole('contentinfo').textContent).toContain('AA 55 01 00 01 BD D4 0D 0A');
    change('行尾', 'NONE');
    click('发送');
    await advance(120);
    expect(write.mock.calls[0]![0]).toEqual(parseHexBytes('AA 55 01 00 01 BD D4'));
    expect(screen.getByLabelText('TX 累计字节').textContent).toBe('7');
    click('计数清零');
    expect([runtime.rxBytes, runtime.txBytes]).toEqual([0, 0]);
    write.mockRejectedValueOnce(Error('write failed'));
    change('手动发送', '01');
    click('发送');
    await advance(100);
    expect(runtime.txBytes).toBe(0);
    expect(runtime.rxBytes).toBeGreaterThan(0);
  });
  it('sends the current manual frame periodically, stops on uncheck and cannot restart on reconnect', async () => {
    const write = vi.spyOn(runtime.transport, 'write');
    change('手动发送', 'AT');
    const enabled = screen.getByLabelText('定时发送') as HTMLInputElement;
    expect((screen.getByLabelText('定时发送间隔') as HTMLInputElement).value).toBe('1000');
    change('定时发送间隔', '50');
    fireEvent.click(enabled);
    await advance(105);
    expect(write).toHaveBeenCalledTimes(2);
    change('手动发送', 'AT+CH2_VAL?');
    tab('参数与指令表');
    await advance(50);
    expect(new TextDecoder().decode(write.mock.calls[2]![0])).toBe('AT+CH2_VAL?\r\n');
    tab('串口收发助手');
    fireEvent.click(enabled);
    await advance(150);
    expect(write).toHaveBeenCalledTimes(3);
    fireEvent.click(enabled);
    await advance(55);
    await act(() => runtime.disconnect());
    await act(() => runtime.connect());
    await advance(200);
    expect(write).toHaveBeenCalledTimes(4);
    expect(enabled.checked).toBe(false);
  });
  it('edits quick slots and exports only filtered lines with timestamps even when hidden', async () => {
    const write = vi.spyOn(runtime.transport, 'write');
    click('快捷指令列表 (6)');
    click('发送 查询通道1');
    await advance(50);
    expect(new TextDecoder().decode(write.mock.calls[0]![0])).toBe('AT+CH1_VAL?\r\n');
    click('新增指令条');
    change('指令名称 7', 'Test');
    change('指令格式 7', 'HEX');
    change('指令内容 7', '01 02 03');
    click('发送 Test');
    await advance(100);
    expect(write.mock.calls[1]![0]).toEqual(Uint8Array.of(1, 2, 3));
    fireEvent.click(screen.getByLabelText('显示时间戳'));
    expect(document.querySelector('time')).toBeNull();
    change('过滤终端日志', 'Connected to');
    click('保存日志 (.txt)');
    expect(files.download).toHaveBeenCalledWith(
      'serialforge-log.txt',
      expect.stringMatching(/^\d{4}-.+Z RX Connected to 192\.168\.1\.100$/),
    );
    fireEvent.click(screen.getByLabelText('HEX 十六进制显示'));
    expect(document.querySelector('.hex')?.textContent).toContain('43 6F 6E');
  });
  it('keeps streaming and recording in four tabs and both splits, previews and plots a live rule', async () => {
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      '串口收发助手', '实时数据解析', '参数与指令表', '波形示波与频谱',
    ]);
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('串口收发助手');
    const epoch = runtime.sessionEpoch;
    click('开始脱敏录制');
    await advance(150);
    const packets = runtime.recorder.capture!.packets;
    const first = packets.length;
    tab('实时数据解析');
    expect(screen.getAllByRole('row')).toHaveLength(5);
    for (const point of runtime.extractor.points.values()) expect(point.stats.count).toBe(15);
    click('选取报文 1');
    const sample = (screen.getByLabelText('测试报文') as HTMLTextAreaElement).value;
    change('测点名称', '电流修正');
    change('倍率 ×', '2');
    change('工程偏移 +', '-1');
    change('报警上限', '5');
    fireEvent.click(screen.getByLabelText('在示波器中绘制数值'));
    await advance(120);
    expect(screen.getByText('解析预览 ' + (JSON.parse(sample).ch2 * 2 - 1).toFixed(2))).toBeTruthy();
    click('添加测点');
    await advance(150);
    const point = [...runtime.extractor.points.values()].at(-1)!;
    expect(point.stats.status).toBe('超上限');
    expect(point.trace!.length).toBe(15);
    click('导出解析数据 (.csv)');
    expect(files.download).toHaveBeenCalledWith(
      'serialforge-monitor.csv',
      expect.stringContaining('电流修正'),
    );
    click('与终端分屏');
    expect(screen.getByRole('textbox', { name: '手动发送' })).toBeTruthy();
    click('取消分屏');
    tab('参数与指令表');
    await advance(100);
    expect(screen.getByText('8 项属性 · 2 个动作')).toBeTruthy();
    tab('波形示波与频谱');
    expect(screen.getByLabelText('通道 电流修正')).toBeTruthy();
    expect(screen.getByLabelText('通道 1')).toBeTruthy();
    click('与终端分屏');
    expect(screen.getByRole('textbox', { name: '手动发送' })).toBeTruthy();
    await advance(100);
    click('自动脚本');
    await advance(100);
    expect(screen.getByRole('dialog', { name: '自动化串口测试脚本' })).toBeTruthy();
    click('关闭');
    tab('实时数据解析');
    expect(runtime.recorder.active).toBe(true);
    expect(runtime.sessionEpoch).toEqual(epoch);
    expect(runtime.recorder.capture!.packets).toBe(packets);
    expect(packets.length).toBeGreaterThan(first);
    expect(point.trace!.length).toBeGreaterThan(40);
    const row = within(screen.getByRole('row', { name: /电流修正/ }));
    fireEvent.click(row.getByText('清零'));
    expect(point.stats.count).toBe(0);
    fireEvent.click(row.getByText('编辑'));
    change('测点名称', '电流补偿');
    click('保存修改');
    fireEvent.click(within(screen.getByRole('row', { name: /电流补偿/ })).getByText('删除'));
    expect(runtime.extractor.points.size).toBe(4);
    tab('串口收发助手');
    click('停止录制');
  });
});
