import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App } from '../../src/app/App';
import { select, sessions, useBench } from '../../src/stores/workbench';

const runtime = sessions.simulator;
const initial = useBench.getInitialState();

describe('Precision Instrument UI Refinements (Channel Solo, Console Filter/Clear, Enter Submit)', () => {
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

  it('displays active transport & epoch pill, filters and clears console frames, and toggles scope channels', async () => {
    expect(screen.getByTestId('active-transport-badge').textContent).toContain('100 Hz 智能称重仿真器');
    expect(screen.getByTestId('active-transport-badge').textContent).toContain('会话代次 #');

    // Toggle scope channels while preventing all channels from turning off
    fireEvent.click(screen.getByRole('tab', { name: '波形示波与频谱' }));
    const chWeight = screen.getByLabelText('通道 重量');
    const chTemp = screen.getByLabelText('通道 温度');
    const chHumi = screen.getByLabelText('通道 湿度');
    const chLight = screen.getByLabelText('通道 光照');
    fireEvent.click(chTemp);
    fireEvent.click(chHumi);
    fireEvent.click(chLight);
    expect(chTemp.getAttribute('aria-pressed')).toBe('false');
    expect(chWeight.getAttribute('aria-pressed')).toBe('true');
    // Clicking the last remaining active channel keeps it active
    fireEvent.click(chWeight);
    expect(chWeight.getAttribute('aria-pressed')).toBe('true');

    // Filter terminal logs by keyword
    fireEvent.click(screen.getByRole('tab', { name: '串口收发助手' }));
    const filterInput = screen.getByLabelText('过滤终端日志');
    fireEvent.change(filterInput, { target: { value: 'Connected to' } });
    expect(screen.getByText(/Connected to 192\.168\.31\.104/)).toBeTruthy();

    // Clear terminal logs & telemetry waveform
    fireEvent.click(screen.getByLabelText('清空终端'));
    expect(runtime.logs.view('all').length).toBe(0);
    await act(() => vi.advanceTimersByTimeAsync(50));
    fireEvent.click(screen.getByRole('tab', { name: '波形示波与频谱' }));
    fireEvent.click(screen.getByLabelText('清空波形'));
    expect(runtime.ring.length).toBe(0);
  });

  it('submits attribute draft immediately on pressing Enter key', async () => {
    const spy = vi.spyOn(runtime.transport, 'write');
    fireEvent.click(screen.getByRole('tab', { name: '设备参数与物模型' }));
    const scaleInput = screen.getByLabelText('重量系数W1 草稿');
    fireEvent.change(scaleInput, { target: { value: '1.25' } });
    fireEvent.keyDown(scaleInput, { key: 'Enter' });
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(spy).toHaveBeenCalled();
    expect(runtime.items['weight.scale']!.reportedValue).toBe(1.25);
  });
});
