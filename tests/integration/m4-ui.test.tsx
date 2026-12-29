import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App';
import { addSession, select, sessions, useBench } from '../../src/stores/workbench';
import { isolationIdle } from '../../src/features/connections/CapabilityDiagnosticsModal';

const r = sessions.simulator;
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const drawing = {
  setTransform: vi.fn(),
  clearRect: vi.fn(),
  beginPath: vi.fn(),
  moveTo: vi.fn(),
  lineTo: vi.fn(),
  stroke: vi.fn(),
  arc: vi.fn(),
  fill: vi.fn(),
  fillRect: vi.fn(),
  fillText: vi.fn(),
  setLineDash: vi.fn(),
};
const gl = {
  isContextLost: () => false,
  createProgram: vi.fn(),
  createShader: vi.fn(),
  shaderSource: vi.fn(),
  compileShader: vi.fn(),
  attachShader: vi.fn(),
  deleteShader: vi.fn(),
  linkProgram: vi.fn(),
  getProgramParameter: () => true,
  createBuffer: vi.fn(),
  getUniformLocation: vi.fn(),
  useProgram: vi.fn(),
  bindBuffer: vi.fn(),
  vertexAttribPointer: vi.fn(),
  enableVertexAttribArray: vi.fn(),
  viewport: vi.fn(),
  clear: vi.fn(),
  uniform4f: vi.fn(),
  uniform3f: vi.fn(),
  bufferData: vi.fn(),
  drawArrays: vi.fn(),
  deleteBuffer: vi.fn(),
  deleteProgram: vi.fn(),
};
beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal('DOMMatrix', class {});
  vi.stubGlobal(
    'Path2D',
    class {
      addPath() {}
      moveTo() {}
      lineTo() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(HTMLCanvasElement.prototype, 'clientHeight', 'get').mockReturnValue(360);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    (type) => (type === 'webgl2' ? gl : drawing) as unknown as RenderingContext,
  );
  useBench.setState(useBench.getInitialState(), true);
  r.clearLogs();
  select();
  await r.connect();
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
afterEach(async () => {
  cleanup();
  await r.disconnect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});
it('renders under StrictMode, falls back on context loss, restores, and suspends hidden frames', async () => {
  fireEvent.click(screen.getByRole('tab', { name: '波形示波与频谱' }));
  await advance(120);
  expect(gl.drawArrays).toHaveBeenCalled();
  const gpu = document.querySelector('canvas[aria-hidden]')!;
  fireEvent(gpu, new Event('webglcontextlost', { cancelable: true }));
  expect(r.scopeBackend).toBe('Canvas2D');
  await advance(100);
  fireEvent(gpu, new Event('webglcontextrestored'));
  expect(r.scopeBackend).toBe('WebGL2');
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  fireEvent(document, new Event('visibilitychange'));
  gl.drawArrays.mockClear();
  await advance(100);
  expect(gl.drawArrays).not.toHaveBeenCalled();
  hidden.mockReturnValue(false);
  fireEvent(document, new Event('visibilitychange'));
  expect(gl.drawArrays).toHaveBeenCalled();
});
it('jumps from canvas to an initially filtered telemetry frame, then freezes the corresponding sample', async () => {
  fireEvent.click(screen.getByRole('tab', { name: '波形示波与频谱' }));
  await advance(1100);
  const canvas = screen.getByLabelText('四通道实时波形');
  const click = new MouseEvent('click', { bubbles: true, clientX: 727 });
  Object.defineProperty(click, 'offsetX', { value: 727 });
  fireEvent(canvas, click);
  const jump = useBench.getState().jump!;
  expect(jump.from).toBe('scope');
  expect(r.ring.frameId(r.ring.nearest(jump.time))).toBe(jump.frameId);
  const row = document.querySelector('.log-line.selected')!;
  expect(row.getAttribute('data-frame')).toBe(String(jump.frameId));
  expect(document.activeElement?.contains(row)).toBe(true);
  fireEvent.click(within(row as HTMLElement).getByTitle('定位波形'));
  expect(useBench.getState().jump).toMatchObject({ from: 'console', frameId: jump.frameId });
  expect(screen.getByText('继续')).toBeTruthy();
  expect(drawing.fillText.mock.calls.some((c) => c[0] === '◆')).toBe(true);
});
it('gates isolation on all active and parked sessions, including recording and flashing', async () => {
  expect(isolationIdle()).toBe(false);
  act(() => addSession());
  expect(isolationIdle()).toBe(false);
  await act(() => r.disconnect());
  expect(isolationIdle()).toBe(true);
  r.recorder.start(r.profile);
  expect(isolationIdle()).toBe(false);
  r.recorder.stop();
  r.flashing = true;
  expect(isolationIdle()).toBe(false);
  r.flashing = false;
});
it('selects a scanned AP and offers the returned URL only as an explicit link', async () => {
  fireEvent.click(screen.getByRole('tab', { name: '烧录·配网·质检工具' }));
  fireEvent.click(screen.getByText('Improv Wi-Fi'));
  const dialog = within(screen.getByRole('dialog'));
  fireEvent.click(dialog.getByText('扫描 Wi-Fi'));
  await advance(100);
  fireEvent.click(dialog.getByText('Lab-IoT'));
  const input = dialog.getByLabelText('Wi-Fi 密码') as HTMLInputElement;
  expect(input.type).toBe('password');
  fireEvent.change(input, { target: { value: 'local-test-42' } });
  fireEvent.click(dialog.getByText('发送配网信息'));
  await advance(100);
  expect(input.value).toBe('');
  expect(dialog.getByRole('link').getAttribute('href')).toBe('http://192.168.31.104/');
  expect(document.body.textContent).not.toContain('local-test-42');
});
it('runs the calibration wizard closed loop and the six-step QC preset', async () => {
  fireEvent.click(screen.getByRole('tab', { name: '烧录·配网·质检工具' }));
  fireEvent.click(screen.getByText('两点校准向导'));
  fireEvent.click(screen.getByText('空载去皮'));
  await advance(100);
  fireEvent.click(screen.getByText('+500g 模拟放砝码'));
  await advance(2500);
  fireEvent.click(screen.getByText('计算并写入 W1 / W2'));
  await advance(250);
  fireEvent.click(screen.getByText('读取并验证'));
  await advance(100);
  expect(screen.getByText(/PASS · 误差/)).toBeTruthy();
  fireEvent.click(screen.getByLabelText('关闭'));
  fireEvent.click(screen.getByText('出厂质检'));
  fireEvent.click(screen.getByText('开始质检'));
  await advance(250);
  const modal = within(screen.getByRole('dialog'));
  expect(modal.getAllByText('PASS')).toHaveLength(7);
  for (const format of ['Markdown', 'JSON', 'CSV']) expect(modal.getByText(format)).toBeTruthy();
});
it('registers isolation only on an explicit idle click without reloading', async () => {
  const register = vi.fn(async () => ({}));
  vi.stubGlobal('navigator', { userAgent: 'Chrome', serviceWorker: { register } });
  fireEvent.click(screen.getByRole('tab', { name: '烧录·配网·质检工具' }));
  fireEvent.click(screen.getByRole('button', { name: '能力诊断' }));
  const enable = screen.getByText('启用跨源隔离 (SAB 极速模式)') as HTMLButtonElement;
  expect(enable.disabled).toBe(true);
  fireEvent.click(enable);
  expect(register).not.toHaveBeenCalled();
  await act(() => r.disconnect());
  await advance(260);
  expect(enable.disabled).toBe(false);
  fireEvent.click(enable);
  await advance(1);
  expect(register).toHaveBeenCalledWith('./coi-serviceworker.js');
  expect(screen.getByText(/手动刷新页面/)).toBeTruthy();
});
it('captures a Single edge, displays measurements and re-arms while RX keeps running', async () => {
  fireEvent.click(screen.getByRole('tab', { name: '波形示波与频谱' }));
  const sim = useBench.getState().slot.transports.simulator;
  sim.injectTestLoad(-sim.loadGrams);
  await advance(2700);
  fireEvent.change(screen.getByLabelText('时间窗口'), { target: { value: '1' } });
  fireEvent.change(screen.getByLabelText('触发模式'), { target: { value: 'Single' } });
  fireEvent.change(screen.getByLabelText('触发电平'), { target: { value: '200' } });
  sim.injectTestLoad(500);
  await advance(800);
  expect(screen.getByText('已触发')).toBeTruthy();
  expect(screen.getByText('继续')).toBeTruthy();
  const total = r.ring.total;
  fireEvent.click(screen.getByText('双游标测量'));
  fireEvent.click(screen.getByText('FFT 频谱'));
  await advance(300);
  expect(r.ring.total).toBeGreaterThan(total);
  expect(screen.getByText(/噪声标准差/)).toBeTruthy();
  expect(screen.getByText(/峰值 .* Hz/)).toBeTruthy();
  fireEvent.click(screen.getByText('重新布防'));
  expect(screen.getByText('等待触发')).toBeTruthy();
});
