import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../../src/app/App';
import { useBench } from '../../src/stores/workbench';

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  useBench.setState(useBench.getInitialState(), true);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('shows capability results, current fallback and Android guidance and copies no token', async () => {
  const writeText = vi.fn(async (_: string) => {});
  vi.stubGlobal('navigator', {
    userAgent: 'Android',
    serial: { getPorts: async () => [{}, {}], requestPort: vi.fn() },
    clipboard: { writeText },
  });
  useBench.getState().slot.transports.websocket.options.token = 'never-copy-this';
  render(<App />);
  fireEvent.click(screen.getByRole('button', { name: '能力诊断' }));
  const dialog = within(screen.getByRole('dialog', { name: '硬件与运行时能力诊断' }));
  for (const item of [
    'Secure Context',
    'Web Serial',
    'WebUSB',
    'Web Bluetooth',
    'WebSocket',
    'BYOB Stream Reader',
    'Cross-Origin Isolated',
    'SharedArrayBuffer',
    'WebGL2',
    'OffscreenCanvas',
    'OPFS Storage',
    'Active Fallback Path',
  ])
    expect(dialog.getByText(item)).toBeTruthy();
  expect(await dialog.findByText('2')).toBeTruthy();
  expect(dialog.getByText(/Android · Web Serial → WebUSB → BLE/)).toBeTruthy();
  fireEvent.click(dialog.getByText('复制诊断信息'));
  expect(await dialog.findByText('已复制')).toBeTruthy();
  expect(writeText.mock.calls[0]?.[0]).toContain('Canvas2D');
  expect(writeText.mock.calls[0]?.[0]).not.toContain('never-copy-this');
  fireEvent.click(dialog.getByLabelText('关闭'));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('supports six sources, per-session transport panels, experimental warning and switching', async () => {
  render(<App />);
  const change = async (label: string, value: string) =>
    act(async () => {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    });
  expect(within(screen.getByLabelText('传输方式')).getAllByRole('option')).toHaveLength(6);
  await change('传输方式', 'serial');
  for (const name of ['DTR', 'RTS', 'Break', 'DTR 脉冲']) {
    expect((screen.getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(true);
  }
  await change('传输方式', 'usb');
  await change('USB 驱动', 'ftdi');
  expect(screen.getByText(/实验性/)).toBeTruthy();
  await change('传输方式', 'ble');
  await change('BLE 配置', 'custom');
  await change('SERVICE UUID', 'ff01');
  await change('写入分片', '128');
  fireEvent.click(screen.getByLabelText('新建会话'));
  expect(useBench.getState().index).toBe(1);
  await change('传输方式', 'websocket');
  expect(screen.getByLabelText('配对 Token').getAttribute('type')).toBe('password');
  await change('桥接协议', 'raw');
  expect(screen.queryByLabelText('配对 Token')).toBeNull();
  await change('当前会话', '0');
  expect((screen.getByLabelText('SERVICE UUID') as HTMLInputElement).value).toBe('ff01');
  expect((screen.getByLabelText('写入分片') as HTMLSelectElement).value).toBe('128');
  fireEvent.click(screen.getByLabelText('新建会话'));
  fireEvent.click(screen.getByLabelText('新建会话'));
  expect((screen.getByLabelText('新建会话') as HTMLButtonElement).disabled).toBe(true);
});
