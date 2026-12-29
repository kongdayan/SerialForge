import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import industrialDefinition from '../../src/themes/industrial';
import industrialCss from '../../src/themes/industrial/theme.css?inline';
import recipesCss from '../../src/styles/recipes.css?inline';
import layoutCss from '../../src/styles/layout.css?inline';
import { assertThemeContract } from '../support/theme-contract';
import { getUiTheme, uiThemes } from '../../src/themes/registry';
import {
  loadUiPreferences,
  UI_PREFERENCES_STORAGE_KEY,
} from '../../src/themes/appearance';
import { resolveTelemetryColorKey } from '../../src/themes/types';
import { App } from '../../src/app/App';
import { addSession, restoreUiPreferences, switchSession, useBench } from '../../src/stores/workbench';

describe('shadcn/ui foundation, zero-!important recipes, theme switcher & Industrial reference theme', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    useBench.setState(useBench.getInitialState(), true);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('validates Industrial reference theme contract, zero !important in shared recipes/layout, and WCAG contrast', () => {
    const parsed = assertThemeContract(industrialDefinition, industrialCss);
    expect(parsed.rootVars.get('--sf-radius-panel')).toBe('0px');
    expect(parsed.rootVars.get('--sf-radius-button')).toBe('0px');
    expect(recipesCss).not.toMatch(/!important/i);
    expect(layoutCss).not.toMatch(/!important/i);
  });

  it('auto-discovers Industrial in registry, resolves arbitrary telemetry colors safely, and falls back on invalid preferences', () => {
    expect(uiThemes.some((t) => t.id === 'industrial')).toBe(true);
    expect(getUiTheme('unknown-theme').id).toBe('industrial');
    expect(resolveTelemetryColorKey('violet', 0)).toBe('violet');
    expect(resolveTelemetryColorKey('unsupported-custom-color', 2)).toBe('amber');

    localStorage.setItem(UI_PREFERENCES_STORAGE_KEY, '{corrupt');
    expect(loadUiPreferences()).toEqual({ uiTheme: 'industrial', theme: 'light' });

    localStorage.setItem(
      UI_PREFERENCES_STORAGE_KEY,
      JSON.stringify({ uiTheme: 'non-existent', theme: 'dark' }),
    );
    expect(loadUiPreferences()).toEqual({ uiTheme: 'industrial', theme: 'dark' });
  });

  it('synchronizes root data-ui-theme and data-theme, persists user changes, and preserves appearance across multi-session switches', async () => {
    await act(async () => {
      render(<App />);
    });
    expect(document.documentElement.dataset.uiTheme).toBe('industrial');
    expect(document.documentElement.dataset.theme).toBe('light');
    // Mounting alone must NOT write preferences to localStorage
    expect(localStorage.getItem(UI_PREFERENCES_STORAGE_KEY)).toBeNull();

    // One-click dark mode toggle
    fireEvent.click(screen.getByLabelText('切换主题'));
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(JSON.parse(localStorage.getItem(UI_PREFERENCES_STORAGE_KEY)!)).toEqual({
      uiTheme: 'industrial',
      theme: 'dark',
    });

    // Open appearance & design theme dialog
    fireEvent.click(screen.getByLabelText('选择界面主题'));
    const dialog = within(screen.getByRole('dialog', { name: '外观与界面主题' }));
    expect(dialog.getByRole('radiogroup', { name: '界面设计系统' })).toBeTruthy();
    fireEvent.click(dialog.getByText('浅色'));
    expect(document.documentElement.dataset.theme).toBe('light');
    fireEvent.click(dialog.getByLabelText('关闭'));

    // Switching sessions preserves uiTheme and theme
    act(() => {
      addSession();
      switchSession(0);
    });
    expect(useBench.getState().uiTheme).toBe('industrial');
    expect(useBench.getState().theme).toBe('light');

    // Startup restore loads persisted preferences cleanly
    localStorage.setItem(
      UI_PREFERENCES_STORAGE_KEY,
      JSON.stringify({ uiTheme: 'industrial', theme: 'dark' }),
    );
    act(() => {
      restoreUiPreferences();
    });
    expect(useBench.getState().theme).toBe('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
  });
});
