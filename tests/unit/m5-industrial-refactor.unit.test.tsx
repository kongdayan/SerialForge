import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import {
  CustomExtractorEngine,
  defaultRules,
  EXTRACTOR_STORAGE_KEY,
  loadExtractorRules,
  saveExtractorRules,
  summary,
  type ExtractorRule,
} from '../../src/core/extractor/CustomExtractorEngine';
import { monitoringCsv, LiveDataExtractorPanel } from '../../src/features/extractor/LiveDataExtractorPanel';
import {
  defaultQuickSlots,
  loadQuickSlots,
  QUICK_COMMANDS_STORAGE_KEY,
  QuickCommands,
} from '../../src/renderers/terminal/QuickCommands';
import { changeSource, select, sessions, useBench } from '../../src/stores/workbench';

describe('v2.1 Industrial Upper-Computer Unit Suite (Persistence, CSV Safety, Cross-Transport & Quick Commands)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(async () => {
    cleanup();
    localStorage.clear();
    await useBench.getState().runtime.disconnect();
    vi.restoreAllMocks();
  });

  it('starts with four generic measurements and six commands independently of v1 storage', () => {
    localStorage.setItem('serialforge.extractorRules.v1', '[]');
    localStorage.setItem('serialforge.quickCommands.v1', '[]');
    expect(EXTRACTOR_STORAGE_KEY).toBe('serialforge.extractorRules.v2');
    expect(QUICK_COMMANDS_STORAGE_KEY).toBe('serialforge.quickCommands.v2');
    expect(loadExtractorRules().map((rule) => [rule.id, summary(rule), rule.unit])).toEqual([
      ['ch1', 'JSON ch1', 'V'],
      ['ch2', 'JSON ch2', 'mA'],
      ['ch3', 'JSON ch3', ''],
      ['ch4', 'JSON ch4', ''],
    ]);
    expect(loadQuickSlots().map((slot) => slot.text)).toEqual([
      'AT', 'AT+VER?', 'AT+CH1_VAL?', 'AT+NET_IP?', 'AT+PING', 'AA 55 01 00 01 BD D4',
    ]);
  });

  it('persists and validates extractor rules in localStorage and falls back safely on corrupt payloads', () => {
    expect(loadExtractorRules()).toEqual(defaultRules);

    const custom: ExtractorRule[] = [
      {
        id: 'pressure',
        name: '管道压力',
        mode: 'prefix',
        prefix: 'PRESS=',
        scale: 0.001,
        offset: 0.1,
        precision: 3,
        unit: 'MPa',
        lowAlarm: 0.2,
        highAlarm: 1.8,
        plotInScope: true,
      },
      {
        id: 'status',
        name: '阀体状态',
        mode: 'prefix',
        prefix: 'STATE=',
      },
    ];
    saveExtractorRules(custom);
    const loaded = loadExtractorRules();
    expect(loaded).toEqual(custom);
    expect(summary(loaded[0]!)).toBe('前缀 PRESS=');

    // Corrupt JSON or invalid rule falls back cleanly to factory defaults
    localStorage.setItem(EXTRACTOR_STORAGE_KEY, '{not-valid-json');
    expect(loadExtractorRules()).toEqual(defaultRules);

    localStorage.setItem(
      EXTRACTOR_STORAGE_KEY,
      JSON.stringify([{ id: 'bad', name: 'Bad', mode: 'csv-column', colIndex: 99, delimiter: ',' }]),
    );
    expect(loadExtractorRules()).toEqual(defaultRules);
  });

  it('enforces the 32-point cap, extracts quoted strings/booleans, and guards CSV exports against formula injection', () => {
    const engine = new CustomExtractorEngine([
      { id: 'quoted', name: '配方名', mode: 'prefix', prefix: 'RECIPE=' },
      { id: 'flag', name: '使能位', mode: 'json-path', path: 'enabled' },
      { id: 'neg', name: '负温测点', mode: 'prefix', prefix: 'T=', unit: '°C' },
    ]);
    engine.processLine('RECIPE="=CMD|\' /C calc\'!A0"');
    engine.processLine('{"enabled":true}');
    engine.processLine('T=-12.5');

    expect(engine.points.get('quoted')!.stats.value).toBe("=CMD|' /C calc'!A0");
    expect(engine.points.get('flag')!.stats.value).toBe('true');
    expect(engine.points.get('neg')!.stats.value).toBe(-12.5);

    // CSV formula strings starting with =/+/@/- get neutralized with leading single quote,
    // whereas genuine negative numeric telemetry (-12.5) remains unprefixed numeric text.
    const csv = monitoringCsv(Array.from(engine.points.values()));
    expect(csv).toContain('"\'=CMD|\' /C calc\'!A0"');
    expect(csv).toContain('"-12.5"');

    // Fill up to 32 rules and verify the 33rd is rejected
    for (let i = engine.points.size; i < 32; i++) {
      engine.set({ id: 'p' + i, name: '测点 ' + i, mode: 'prefix', prefix: 'K' + i + '=' });
    }
    expect(engine.points.size).toBe(32);
    expect(() =>
      engine.set({ id: 'overflow', name: '超限测点', mode: 'prefix', prefix: 'OVER=' }),
    ).toThrow(/最多添加 32 个测点/);
  });

  it('preserves user-defined extractor rules when switching transport from simulator to physical Web Serial', async () => {
    useBench.setState(useBench.getInitialState(), true);
    sessions.simulator.extractor.replaceRules([
      ...defaultRules,
      { id: 'adc-ch1', name: '母线电压', mode: 'prefix', prefix: 'VBUS=', scale: 0.1, unit: 'V' },
    ]);
    expect(useBench.getState().source).toBe('simulator');

    changeSource('serial');
    // Allow async disconnect/switch promise microtasks to flush
    await act(async () => {
      await Promise.resolve();
    });

    expect(useBench.getState().source).toBe('serial');
    expect(useBench.getState().runtime.extractor.points.has('adc-ch1')).toBe(true);
    expect(useBench.getState().runtime.extractor.points.get('adc-ch1')!.rule.name).toBe('母线电压');

    // Clean up back to defaultRules
    sessions.simulator.extractor.replaceRules(defaultRules);
    sessions.serial.extractor.replaceRules(defaultRules);
  });

  it('persists QuickCommands across remounts, fires on Enter key, and restores factory defaults on demand', async () => {
    useBench.setState(useBench.getInitialState(), true);
    select();
    const runtime = sessions.simulator;
    await runtime.connect();
    const writeSpy = vi.spyOn(runtime.transport, 'write');

    const { unmount } = render(<QuickCommands />);
    fireEvent.click(screen.getByRole('button', { name: /快捷指令列表/ }));
    fireEvent.click(screen.getByRole('button', { name: '新增指令条' }));

    fireEvent.change(screen.getByLabelText('指令名称 7'), { target: { value: '读取母线' } });
    fireEvent.change(screen.getByLabelText('指令内容 7'), { target: { value: 'AT+VBUS?' } });

    // Press Enter directly inside the slot input to send immediately
    fireEvent.keyDown(screen.getByLabelText('指令内容 7'), { key: 'Enter' });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 40));
    });
    expect(writeSpy).toHaveBeenCalledTimes(1);
    expect(new TextDecoder().decode(writeSpy.mock.calls[0]![0])).toBe('AT+VBUS?\r\n');

    // Unmount and remount to confirm localStorage persistence
    unmount();
    expect(loadQuickSlots()).toHaveLength(7);
    expect(loadQuickSlots()[6]).toEqual({ name: '读取母线', mode: 'ASCII', text: 'AT+VBUS?' });

    render(<QuickCommands />);
    fireEvent.click(screen.getByRole('button', { name: /快捷指令列表 \(7\)/ }));
    fireEvent.click(screen.getByRole('button', { name: '恢复默认指令' }));
    expect(loadQuickSlots()).toEqual(defaultQuickSlots);

    // Corrupt storage falls back safely
    localStorage.setItem(QUICK_COMMANDS_STORAGE_KEY, '["broken"]');
    expect(loadQuickSlots()).toEqual(defaultQuickSlots);
  });

  it('restores default monitoring points via 恢复默认测点 button in LiveDataExtractorPanel', () => {
    useBench.setState(useBench.getInitialState(), true);
    const runtime = useBench.getState().runtime;
    runtime.extractor.replaceRules([{ id: 'only-one', name: '单测点', mode: 'prefix', prefix: 'X=' }]);
    saveExtractorRules(runtime.extractor.rules());

    render(<LiveDataExtractorPanel />);
    expect(runtime.extractor.points.size).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: '恢复默认测点' }));
    expect(runtime.extractor.points.size).toBe(defaultRules.length);
    expect(loadExtractorRules()).toEqual(defaultRules);
  });
});
