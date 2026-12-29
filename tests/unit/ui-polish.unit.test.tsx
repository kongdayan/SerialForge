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
    expect(screen.getByTestId('active-transport-badge').textContent).toContain('100 Hz 通用串口仿真源');
    expect(screen.getByTestId('active-transport-badge').textContent).toContain('会话代次 #');

    // Toggle scope channels while preventing all channels from turning off
    fireEvent.click(screen.getByRole('tab', { name: '波形示波与频谱' }));
    const ch1 = screen.getByLabelText('通道 1');
    const ch2 = screen.getByLabelText('通道 2');
    const ch3 = screen.getByLabelText('通道 3');
    const ch4 = screen.getByLabelText('通道 4');
    fireEvent.click(ch2);
    fireEvent.click(ch3);
    fireEvent.click(ch4);
    expect(ch2.getAttribute('aria-pressed')).toBe('false');
    expect(ch1.getAttribute('aria-pressed')).toBe('true');
    // Clicking the last remaining active channel keeps it active
    fireEvent.click(ch1);
    expect(ch1.getAttribute('aria-pressed')).toBe('true');

    // Filter terminal logs by keyword
    fireEvent.click(screen.getByRole('tab', { name: '串口收发助手' }));
    const filterInput = screen.getByLabelText('过滤终端日志');
    fireEvent.change(filterInput, { target: { value: 'Connected to' } });
    expect(screen.getByText(/Connected to 192\.168\.1\.100/)).toBeTruthy();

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
    fireEvent.click(screen.getByRole('tab', { name: '参数与指令表' }));
    const gainInput = screen.getByLabelText('通道1增益 草稿');
    fireEvent.change(gainInput, { target: { value: '1.25' } });
    fireEvent.keyDown(gainInput, { key: 'Enter' });
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(spy).toHaveBeenCalled();
    expect(runtime.items['ch1.gain']!.reportedValue).toBe(1.25);
  });
});
