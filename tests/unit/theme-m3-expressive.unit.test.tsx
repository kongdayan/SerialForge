import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App';
import { useBench } from '../../src/stores/workbench';
import { loadUiPreferences, syncRootThemeAttributes, UI_PREFERENCES_STORAGE_KEY } from '../../src/themes/appearance';
import definition from '../../src/themes/m3-expressive';
import cssSource from '../../src/themes/m3-expressive/theme.css?inline';
import { TELEMETRY_COLOR_KEYS } from '../../src/themes/types';
import { assertThemeContract, contrastRatio, parseRgbTriplet } from '../support/theme-contract';

describe('M3 Expressive', () => {
  it('preserves the spring-driven pill morph and tonal surfaces in both modes', () => {
    const parsed = assertThemeContract(definition, cssSource);
    const { rootVars } = parsed;
    expect(definition.id).toBe('m3-expressive');
    expect(definition.order).toBe(20);
    expect(rootVars.get('--sf-radius-button')).toBe('999px');
    expect(rootVars.get('--sf-radius-button-active')).toBe('10px');
    expect(rootVars.get('--sf-press-scale')).toBe('0.975');
    expect(rootVars.get('--sf-ease-spring')).toBe('cubic-bezier(0.22, 1.25, 0.36, 1)');
    expect(rootVars.get('--sf-radius-panel')).toBe('18px');
    expect(rootVars.get('--sf-radius-dialog')).toBe('24px');
    expect(rootVars.get('--sf-shell-gap')).toBe('7px');
    expect(rootVars.get('--sf-table-row-height')).toBe('31px');

    for (const mode of definition.modes) {
      const vars = mode === 'light' ? parsed.lightVars : parsed.darkVars;
      const rgb = (key: string) => parseRgbTriplet(vars.get(key)!, key);
      const swatches = ['--sf-chassis', '--sf-panel', '--primary'].map(
        (key) => '#' + rgb(key).map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase(),
      );
      expect(swatches).toEqual(definition.preview[mode]);
      expect(vars.get('--sf-table-column-border')).toBe('0px solid transparent');
      // Secondary and outline buttons share a hover fill but keep different text colors.
      for (const fg of ['--secondary-foreground', '--foreground', '--sf-button-selected-fg']) {
        expect(contrastRatio(rgb(fg), rgb('--sf-button-hover-bg'))).toBeGreaterThanOrEqual(4.5);
      }
      for (const bar of ['topbar', 'footer']) {
        const bg = rgb(`--sf-${bar}-bg`);
        expect(bg).toEqual(rgb('--sf-surface-container-high'));
        expect(contrastRatio(rgb(`--sf-${bar}-fg`), bg)).toBeGreaterThanOrEqual(7);
      }
      if (mode === 'dark') {
        expect(contrastRatio(rgb('--primary-foreground'), rgb('--primary'))).toBeGreaterThan(9);
      }
      const traces = TELEMETRY_COLOR_KEYS.map((key) => rgb(`--sf-${key}`).join(' '));
      expect(new Set(traces).size).toBe(5);
    }
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    localStorage.removeItem(UI_PREFERENCES_STORAGE_KEY);
    const initial = useBench.getInitialState();
    useBench.setState(initial, true);
    syncRootThemeAttributes(initial.uiTheme, initial.theme);
  });

  it('applies the selected theme and keeps it when switching between light and dark', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    await act(async () => {
      render(<App />);
    });
    fireEvent.click(screen.getByLabelText('选择界面主题'));
    const dialog = within(screen.getByRole('dialog', { name: '外观与界面主题' }));
    const option = dialog.getByRole('radio', { name: /M3 Expressive 灵动表现/ });
    fireEvent.click(option);
    expect(option.getAttribute('aria-checked')).toBe('true');
    expect(document.documentElement.dataset.uiTheme).toBe('m3-expressive');
    expect(document.documentElement.dataset.theme).toBe('light');

    fireEvent.click(dialog.getByRole('button', { name: '深色' }));
    expect(document.documentElement.dataset.uiTheme).toBe('m3-expressive');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(loadUiPreferences()).toEqual({ uiTheme: 'm3-expressive', theme: 'dark' });
  });
});
