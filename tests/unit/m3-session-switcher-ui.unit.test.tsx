import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App } from '../../src/app/App';
import { bridge, select, sessionAt, sessions, useBench } from '../../src/stores/workbench';

const initial = useBench.getInitialState();

describe('M3 Multi-Session Top-Bar Switcher & Immediate Peer Bridge Target Regression', () => {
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
    bridge.stop();
    useBench.setState(initial, true);
    select();
    await sessions.simulator.connect();
    render(<App />);
  });

  afterEach(async () => {
    bridge.stop();
    cleanup();
    for (let i = 0; i < 4; i++) {
      await sessionAt(i)?.runtime.disconnect();
    }
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('auto-targets Session 1 when adding Session 2 and allows one-click bridging and top-bar switching', async () => {
    // Add Session 2 -> focus automatically moves to S2 (index 1)
    fireEvent.click(screen.getByLabelText('新建会话'));
    expect(screen.getByTestId('active-transport-badge').textContent).toContain('S2 ·');

    // Connect S2 simulator and advance past 100ms refresh tick so button enables
    await act(async () => {
      fireEvent.click(screen.getByText('连接设备'));
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(useBench.getState().runtime.state).toBe('connected');

    // Start transparent bridge immediately WITHOUT touching the target dropdown
    await act(async () => {
      fireEvent.click(screen.getByText('开始桥接'));
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(bridge.state).toBe('running');
    expect(screen.getByTestId('active-bridge-badge').textContent).toContain('桥接运行中');

    // Switch back to S1 via top instrument bar quick-pill
    fireEvent.click(screen.getByLabelText('切换至会话 1'));
    expect(screen.getByTestId('active-transport-badge').textContent).toContain('S1 ·');
  });
});
