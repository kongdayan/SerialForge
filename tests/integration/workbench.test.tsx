import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../../src/app/App';
import { sessions, useBench, select } from '../../src/stores/workbench';
import { MASK } from '../../src/core/protocol/template/ProtocolTemplateEngine';

const runtime = sessions.simulator;
const initial = useBench.getInitialState();
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  useBench.setState(initial, true);
  select();
  await runtime.connect();
  render(<App />);
});
afterEach(async () => {
  cleanup();
  await runtime.disconnect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it('passes the displayed packet to the writer and keeps passwords out of the rendered preview and console', async () => {
  const spy = vi.spyOn(runtime.transport, 'write');
  fireEvent.click(screen.getByRole('tab', { name: '设备参数与物模型' }));
  fireEvent.click(screen.getByText('NDJSON'));
  fireEvent.click(screen.getByText('网络'));
  const ssid = screen.getByLabelText('SSID');
  fireEvent.change(ssid, { target: { value: '工作台 "A",5G' } });
  const password = screen.getByLabelText('密码');
  fireEvent.change(password, { target: { value: 'never-visible9' } });
  expect(password.getAttribute('type')).toBe('password');
  const write = within(ssid.closest('article')!).getByText('写入');
  fireEvent.mouseEnter(write);
  const packet = useBench.getState().preview!;
  expect(screen.getByRole('contentinfo').textContent).toContain(MASK);
  expect(screen.getByRole('contentinfo').textContent).toContain(packet.byteLength + ' B');
  fireEvent.focus(write);
  fireEvent.click(write);
  await act(() => vi.advanceTimersByTimeAsync(120));
  expect(spy.mock.calls[0]![0]).toEqual(packet.bytes);
  expect(runtime.items['wifi.config']!.reportedValue).toEqual({ ssid: '工作台 "A",5G' });
  expect(document.body.textContent).not.toContain('never-visible9');
});
it('sends HEX manually, restores history, virtualizes rows and handles pause and theme controls', async () => {
  const spy = vi.spyOn(runtime.transport, 'write');
  fireEvent.change(screen.getByLabelText('发送模式'), { target: { value: 'HEX' } });
  const input = screen.getByLabelText('手动发送') as HTMLInputElement;
  fireEvent.change(input, { target: { value: '41 54' } });
  fireEvent.click(screen.getByText('发送'));
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(Array.from(spy.mock.calls[0]![0])).toEqual([65, 84, 13, 10]);
  fireEvent.keyDown(input, { key: 'ArrowUp' });
  expect(input.value).toBe('41 54');
  fireEvent.click(screen.getByRole('tab', { name: '波形示波与频谱' }));
  fireEvent.keyDown(document.body, { code: 'Space' });
  expect(screen.getByText('继续')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('切换主题'));
  expect(document.documentElement.dataset.theme).toBe('dark');
  for (let i = 0; i < 20100; i++)
    runtime.logs.push({
      frameId: 50000 + i,
      direction: 'rx',
      kind: 'telemetry',
      timestampUs: i,
      rawBytes: new Uint8Array(),
      text: 'line ' + i,
    });
  fireEvent.click(screen.getByRole('tab', { name: '串口收发助手' }));
  fireEvent.click(screen.getByText('仅遥测'));
  expect(runtime.logs.view().length).toBe(20000);
  expect(document.querySelectorAll('.log-line').length).toBeLessThan(20);
  expect(screen.getByText('line 20099')).toBeTruthy();
});
