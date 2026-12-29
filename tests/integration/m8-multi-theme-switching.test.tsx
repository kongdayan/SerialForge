import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { App } from '../../src/app/App';
import { RemoteViewerSession } from '../../src/core/tailcat/RemoteViewerSession';
import { RemoteViewerWorkbench } from '../../src/features/tailcat/RemoteViewerWorkbench';
import { uiThemes } from '../../src/themes/registry';
import {
  loadUiPreferences,
  syncRootThemeAttributes,
  UI_PREFERENCES_STORAGE_KEY,
} from '../../src/themes/appearance';
import { sessions, useBench } from '../../src/stores/workbench';

describe('M8 multi-theme registry & live appearance switching integration', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const initial = useBench.getInitialState();
    useBench.setState(initial, true);
    syncRootThemeAttributes(initial.uiTheme, initial.theme);
  });

  afterEach(async () => {
    await act(async () => {
      await sessions.simulator.disconnect();
    });
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('auto-discovers all 4 UI design systems in deterministic display order', () => {
    expect(uiThemes.map((t) => t.id)).toEqual([
      'industrial',
      'm3-expressive',
      'geist-studio',
      'cupertino-hig',
    ]);
    expect(uiThemes.map((t) => t.order)).toEqual([10, 20, 30, 40]);
  });

  it('switches across all 4 themes × 2 modes without disrupting active serial sessions or telemetry', async () => {
    await act(async () => {
      render(<App />);
    });

    // Ensure built-in 100 Hz simulated transport is actively connected
    await act(async () => {
      if (useBench.getState().runtime.state !== 'connected') {
        await useBench.getState().runtime.connect();
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    const runtimeBefore = useBench.getState().runtime;
    expect(runtimeBefore.state).toBe('connected');
    const epochBefore = runtimeBefore.sessionEpoch;
    const logsBefore = runtimeBefore.logs.view('all').length;
    expect(logsBefore).toBeGreaterThan(0);

    fireEvent.click(screen.getByLabelText('选择界面主题'));
    const dialog = within(screen.getByRole('dialog', { name: '外观与界面主题' }));
    expect(dialog.getAllByRole('radio')).toHaveLength(4);

    for (const themeDef of uiThemes) {
      for (const mode of themeDef.modes) {
        fireEvent.click(dialog.getByRole('radio', { name: new RegExp(themeDef.label) }));
        fireEvent.click(dialog.getByRole('button', { name: mode === 'dark' ? '深色' : '浅色' }));

        expect(document.documentElement.dataset.uiTheme).toBe(themeDef.id);
        expect(document.documentElement.dataset.theme).toBe(mode);
        expect(loadUiPreferences()).toEqual({ uiTheme: themeDef.id, theme: mode });

        const runtimeNow = useBench.getState().runtime;
        expect(runtimeNow).toBe(runtimeBefore);
        expect(runtimeNow.state).toBe('connected');
        expect(runtimeNow.sessionEpoch).toBe(epochBefore);
        expect(runtimeNow.logs.view('all').length).toBeGreaterThanOrEqual(logsBefore);
      }
    }
  });

  it('supports live theme switching inside the isolated Tailcat RemoteViewerWorkbench', async () => {
    const viewer = new RemoteViewerSession('a'.repeat(32));
    await act(async () => {
      render(<RemoteViewerWorkbench viewer={viewer} exit={() => {}} />);
    });

    fireEvent.click(screen.getByLabelText('选择界面主题'));
    const dialog = within(screen.getByRole('dialog', { name: '外观与界面主题' }));
    fireEvent.click(dialog.getByRole('radio', { name: /Cupertino HIG 原生桌面/ }));
    fireEvent.click(dialog.getByRole('button', { name: '深色' }));

    expect(document.documentElement.dataset.uiTheme).toBe('cupertino-hig');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem(UI_PREFERENCES_STORAGE_KEY)).toContain('cupertino-hig');
    viewer.dispose();
  });

  it('honors valid ?uiTheme=...&theme=... URL query overrides without writing to localStorage', () => {
    const prevHref = window.location.href;
    window.history.replaceState(null, '', '/?uiTheme=m3-expressive&theme=dark');
    try {
      expect(loadUiPreferences()).toEqual({ uiTheme: 'm3-expressive', theme: 'dark' });
      expect(localStorage.getItem(UI_PREFERENCES_STORAGE_KEY)).toBeNull();
    } finally {
      window.history.replaceState(null, '', prevHref);
    }
  });
});
