import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App';
import { bluetoothAtLibrary, searchAtCatalog } from '../../src/core/at/bluetoothAtLibrary';
import { SmartScaleSimulatorTransport } from '../../src/core/transport/simulator/SmartScaleSimulatorTransport';
import {
  appendQuickSlots,
  loadQuickSlots,
  QUICK_COMMANDS_STORAGE_KEY,
} from '../../src/renderers/terminal/QuickCommands';
import { select, sessions, useBench } from '../../src/stores/workbench';

const runtime = sessions.simulator;
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const change = (name: string, value: string) =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const choose = (id: string) => change('选择蓝牙或无线模块', id);
const advance = (ms = 110) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const encode = (text: string) => new TextEncoder().encode(text);
function preview(text: string, eol: string) {
  const footer = screen.getByRole('contentinfo');
  expect(footer.querySelector('code')?.textContent).toBe(JSON.stringify(text).slice(1, -1));
  expect(footer.lastElementChild?.textContent).toBe(eol);
  expect(Array.from(useBench.getState().preview!.bytes)).toEqual(Array.from(encode(text)));
}

describe('Bluetooth and wireless AT library', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    useBench.setState(useBench.getInitialState(), true);
    runtime.configure(useBench.getState().profile);
    runtime.clearLogs();
    select();
  });
  afterEach(async () => {
    cleanup();
    await runtime.disconnect();
    vi.restoreAllMocks();
    vi.useRealTimers();
    localStorage.clear();
  });

  it('includes every module, its command set, framing rules and searchable hardware metadata', () => {
    const modules = Object.fromEntries(bluetoothAtLibrary.map((m) => [m.id, m]));
    expect(bluetoothAtLibrary).toHaveLength(12);
    expect(Object.fromEntries(bluetoothAtLibrary.map((m) => [m.id, m.commands.length]))).toEqual({
      hm10: 25,
      at09: 24,
      ch9141: 21,
      'esp-at-ble': 28,
      jdy23: 19,
      jdy33: 24,
      'dx-bt24': 19,
      'ebyte-e104': 20,
      feasycom: 19,
      hc05: 22,
      hc06: 12,
      kt6368a: 13,
    });
    const commands = bluetoothAtLibrary.flatMap((m) => m.commands);
    expect(commands.length).toBeGreaterThanOrEqual(155);
    expect(new Set(commands.map((cmd) => cmd.id)).size).toBe(commands.length);
    expect(modules.hm10?.defaultEol).toBe('NONE');
    expect(modules.hc06?.defaultEol).toBe('NONE');
    expect(modules.hc05).toMatchObject({ defaultBaud: 38400, defaultEol: 'CRLF' });
    expect(commands.filter((cmd) => cmd.eol === 'NONE').map((cmd) => cmd.id)).toEqual([
      'ch9141/AT...',
      'esp-at-ble/+++',
      'ebyte-e104/+++',
    ]);
    expect(searchAtCatalog(bluetoothAtLibrary, { family: 'classic', query: ' bc417 ' })).toHaveLength(22);
    expect(
      searchAtCatalog(bluetoothAtLibrary, { moduleId: 'hm10', category: 'uart-power', query: '代号 4' }).map(
        ({ command }) => command.command,
      ),
    ).toEqual(['AT+BAUD4']);
  });

  it('filters by family, chip, command and category, including global results in split view', () => {
    render(<App />);
    click('AT 指令库');
    const dock = within(screen.getByLabelText('蓝牙 / BLE 模组 AT 指令库'));
    click('经典蓝牙 SPP');
    expect(dock.getAllByRole('option')).toHaveLength(3);
    expect(dock.getByText('38400 8N1')).toBeTruthy();
    click('BLE 低功耗蓝牙');
    change('搜索 AT 指令', 'UUID');
    click('UUID与透传');
    expect(dock.getByText('AT+UUID?')).toBeTruthy();
    expect(dock.queryByText('AT+ROLE?')).toBeNull();
    fireEvent.click(within(dock.getByRole('group', { name: '指令分类' })).getByText('全部'));
    change('搜索 AT 指令', 'CH9141');
    click('全局搜索全部 12 款模块');
    expect(dock.getByText('AT+BLEMODE?')).toBeTruthy();
    change('搜索 AT 指令', 'blescan');
    expect(dock.getByText('AT+BLESCAN=1,5')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '实时数据解析' }));
    click('与终端分屏');
    expect(screen.getByLabelText('手动发送')).toBeTruthy();
    expect(screen.getByLabelText('发送指令 AT+BLESCAN=1,5')).toBeTruthy();
  });

  it('applies recommendations offline, fills editable ASCII with exact EOL, and never sends on fill', async () => {
    render(<App />);
    click('AT 指令库');
    expect((screen.getByLabelText('发送指令 AT') as HTMLButtonElement).disabled).toBe(true);
    change('发送模式', 'HEX');
    change('附加校验', 'xor');
    click('应用推荐串口与行尾');
    expect(useBench.getState()).toMatchObject({
      settings: { baudRate: 9600 },
      eol: 'NONE',
      mode: 'ASCII',
      checksum: 'none',
    });
    click('填入 查询主从角色');
    expect((screen.getByLabelText('手动发送') as HTMLInputElement).value).toBe('AT+ROLE?');
    preview('AT+ROLE?', 'NONE');
    choose('hc05');
    click('应用推荐串口与行尾');
    expect(useBench.getState().settings.baudRate).toBe(38400);
    click('填入 查询主从角色');
    preview('AT+ROLE?\r\n', 'CRLF');
    await act(() => runtime.connect());
    await advance();
    const write = vi.spyOn(runtime.transport, 'write');
    fireEvent.click(screen.getByLabelText('定时发送'));
    choose('esp-at-ble');
    click('填入 退出 BLE SPP 透传');
    preview('+++', 'NONE');
    expect(runtime.cycling).toBe(false);
    await advance(1200);
    expect(write).not.toHaveBeenCalled();
    click('应用推荐串口与行尾');
    expect(useBench.getState().settings.baudRate).toBe(38400);
    expect(useBench.getState().eol).toBe('CRLF');
    await act(() => runtime.disconnect());
    await advance();
    expect(useBench.getState().settings.baudRate).toBe(115200);
  });

  it('sends exact bytes, invalidates a cached preview when only EOL changes, and displays simulator RX', async () => {
    await runtime.connect();
    const write = vi.spyOn(runtime.transport, 'write');
    render(<App />);
    click('AT 指令库');
    change('附加校验', 'modbus');
    for (const [id, cmd, eol] of [
      ['hm10', 'AT+ROLE?', 'NONE'],
      ['hc05', 'AT+ROLE?', 'CRLF'],
      ['esp-at-ble', '+++', 'NONE'],
      ['esp-at-ble', 'AT+BLEINIT=2', 'CRLF'],
      ['esp-at-ble', 'AT+BLESCAN=1,5', 'CRLF'],
    ] as const) {
      choose(id);
      fireEvent.click(screen.getByLabelText('发送指令 ' + cmd));
      await advance();
      const text = cmd + (eol === 'NONE' ? '' : '\r\n');
      expect(write.mock.calls.at(-1)?.[0]).toEqual(encode(text));
      preview(text, eol);
    }
    expect(write).toHaveBeenCalledTimes(5);
    expect(document.querySelector('.terminal-stack')?.textContent).toContain('+BLESCAN:"24:0a:c4:03:f4:d6"');
    vi.spyOn(runtime, 'readOnly', 'get').mockReturnValue(true);
    await advance();
    expect((screen.getByLabelText('发送指令 +++') as HTMLButtonElement).disabled).toBe(true);
  });

  it('updates saved slots live, deduplicates batch imports and sends persisted overrides on Enter and click', async () => {
    await runtime.connect();
    const write = vi.spyOn(runtime.transport, 'write');
    const app = render(<App />);
    click('快捷指令列表 (6)');
    click('从 AT 指令库导入');
    click('收藏 查询主从角色');
    expect((screen.getByLabelText('指令内容 7') as HTMLInputElement).value).toBe('AT+ROLE?');
    click('导入本模块常用指令到快捷栏');
    const slots = loadQuickSlots();
    expect(slots.length).toBeGreaterThan(7);
    expect(slots[6]).toMatchObject({ eol: 'NONE', mode: 'ASCII', text: 'AT+ROLE?' });
    click('导入本模块常用指令到快捷栏');
    expect(loadQuickSlots()).toEqual(slots);
    app.unmount();
    render(<App />);
    click('快捷指令列表 (' + slots.length + ')');
    fireEvent.keyDown(screen.getByLabelText('指令内容 7'), { key: 'Enter' });
    await advance();
    preview('AT+ROLE?', 'NONE');
    change('指令行尾 7', 'CRLF');
    click('发送 查询主从角色');
    await advance();
    preview('AT+ROLE?\r\n', 'CRLF');
    change('指令格式 7', 'HEX');
    change('指令内容 7', '41 54');
    click('发送 查询主从角色');
    await advance();
    preview('AT', 'NONE');
    expect(write.mock.calls.map(([bytes]) => [...bytes])).toEqual(
      ['AT+ROLE?', 'AT+ROLE?\r\n', 'AT'].map((text) => [...encode(text)]),
    );
  });

  it('rejects invalid saved EOL values and caps imports at 64 without overwriting existing slots', () => {
    const slot = { name: '测试', text: 'AT', mode: 'ASCII', eol: 'NONE' } as const;
    localStorage.setItem(QUICK_COMMANDS_STORAGE_KEY, JSON.stringify([slot, { ...slot, eol: 'toString' }]));
    expect(loadQuickSlots()).toEqual([slot]);
    const result = appendQuickSlots([
      { ...slot, eol: 'CRLF' },
      ...Array.from({ length: 70 }, (_, i) => ({ ...slot, name: String(i) })),
    ]);
    expect(result).toMatchObject({ added: 63, overflow: 7, conflicts: 1 });
    expect(loadQuickSlots()).toHaveLength(64);
    expect(loadQuickSlots()[0]).toEqual(slot);
  });

  it('answers each BLE probe and preserves errors for unknown or malformed commands', async () => {
    const sim = new SmartScaleSimulatorTransport();
    let rx = '';
    sim.onChunk(({ bytes }) => {
      rx += new TextDecoder().decode(bytes);
    });
    await sim.connect();
    try {
      for (const cmd of [
        'AT',
        'AT+VER?',
        'AT+VERSION',
        'AT+VERS?',
        'AT+GMR',
        'AT+ADDR?',
        'AT+LADDR',
        'AT+MAC?',
        'AT+BLEADDR?',
        'AT+NAME?',
        'AT+BLENAME?',
        'AT+ROLE?',
        'AT+BAUD?',
        'AT+UUID?',
        'AT+CHAR?',
        'AT+STAT',
        'AT+BLESTA?',
        'AT+BLEINIT=2',
        'AT+BLEINIT?',
        'AT+BLEADVSTART',
        'AT+BLESCAN=1,5',
      ]) {
        rx = '';
        await sim.write(encode(cmd));
        expect(rx, cmd).toMatch(/OK\r\n$/);
        if (cmd === 'AT+BLEINIT?') expect(rx).toContain('+BLEINIT:2');
        if (cmd === 'AT+VERSION') expect(rx).toContain('SerialForge-Sim-BLE');
      }
      for (const cmd of ['AT+UNKNOWN', 'AT+BLEINIT=3', 'AT+BLESCAN=oops']) {
        rx = '';
        await sim.write(encode(cmd));
        expect(rx).toMatch(/^ERROR:/);
      }
    } finally {
      await sim.disconnect();
    }
  });
});
