import { it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import { App } from '../../src/app/App';
import { useBench, sessions, select } from '../../src/stores/workbench';
import { smartScaleProfile } from '../../src/profiles/builtin/smartScaleProfile';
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
  sessions.simulator.configure(smartScaleProfile);
  select();
  await sessions.simulator.connect();
  render(<App />);
});
afterEach(async () => {
  cleanup();
  await useBench.getState().runtime.disconnect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
it('exercises live sandbox, exported code and RX selection binding without sending', () => {
  const spy = vi.spyOn(sessions.simulator.transport, 'write');
  fireEvent.click(screen.getByRole('tab', { name: '设备参数与物模型' }));
  fireEvent.click(screen.getByText('协议测试与代码生成'));
  const modal = within(screen.getByRole('dialog'));
  expect(modal.getByRole('status').textContent).toContain('Verified');
  fireEvent.change(modal.getByLabelText('测试指令'), { target: { value: 'weight.scale/set' } });
  fireEvent.change(modal.getByLabelText('测试草稿'), { target: { value: '2.5' } });
  expect(modal.getByText(/AT\+WEIGHT_SCALE=2.5/)).toBeTruthy();
  fireEvent.change(modal.getByLabelText('响应'), { target: { value: 'V={{number:value}}' } });
  fireEvent.change(modal.getByLabelText('模拟 RX 回包'), { target: { value: 'V=2.5\nOK' } });
  expect(modal.getByRole('status').textContent).toContain('Verified');
  fireEvent.change(modal.getByLabelText('模拟 RX 回包'), { target: { value: 'ERROR:wrong' } });
  expect(modal.getByRole('status').textContent).toContain('Error');
  fireEvent.click(modal.getByText('保存模板'));
  expect(useBench.getState().profile.attributes[1]!.rx?.response).toBe('V={{number:value}}');
  fireEvent.click(screen.getByText('协议测试与代码生成'));
  fireEvent.click(screen.getByText('serialforge_protocol.h'));
  expect(screen.getByText(/sf_parse/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText('关闭'));
  fireEvent.click(screen.getByRole('tab', { name: '串口收发助手' }));
  const text = screen.getByText('Connected to 192.168.31.104');
  const range = document.createRange();
  range.setStart(text.firstChild!, 13);
  range.setEnd(text.firstChild!, text.textContent!.length);
  window.getSelection()!.addRange(range);
  fireEvent.mouseUp(text);
  expect((screen.getByLabelText('RX 响应模板') as HTMLTextAreaElement).value).toBe(
    'Connected to {{ipv4:value}}',
  );
  fireEvent.click(screen.getByText('保存绑定'));
  expect(useBench.getState().profile.attributes.find((a) => a.id === 'wifi.ip')!.rx?.response).toBe(
    'Connected to {{ipv4:value}}',
  );
  expect(spy).not.toHaveBeenCalled();
});
it('records and loads a replay, disables hardware commands and can step a frame', async () => {
  fireEvent.click(screen.getByText('开始脱敏录制'));
  await act(() => vi.advanceTimersByTimeAsync(120));
  fireEvent.click(screen.getByText('停止录制'));
  expect(screen.getByText('.sforge.json')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('传输方式'), { target: { value: 'replay' } });
  await act(() => vi.advanceTimersByTimeAsync(120));
  fireEvent.click(screen.getByText('最近录制'));
  fireEvent.click(screen.getByText('载入回放'));
  await act(() => vi.advanceTimersByTimeAsync(120));
  fireEvent.click(screen.getByText('单帧'));
  expect(useBench.getState().runtime.ring.length).toBe(1);
  fireEvent.click(screen.getByRole('tab', { name: '设备参数与物模型' }));
  expect((screen.getAllByText('查询')[0] as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('tab', { name: '串口收发助手' }));
  expect((screen.getByText('发送') as HTMLButtonElement).disabled).toBe(true);
});
it('shows the exact seven-byte query without a text terminator in the binary preview', () => {
  fireEvent.click(screen.getByRole('tab', { name: '设备参数与物模型' }));
  fireEvent.click(screen.getByRole('button', { name: 'HEX' }));
  const footer = screen.getByRole('contentinfo');
  expect(footer.textContent).toContain('AA 55 01 00 01 BD D4');
  expect(footer.textContent).toContain('7 B');
  expect(footer.textContent).toContain('NONE');
});
