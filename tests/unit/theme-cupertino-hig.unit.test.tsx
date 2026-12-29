import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App';
import { restoreUiPreferences } from '../../src/stores/workbench';
import { loadUiPreferences, UI_PREFERENCES_STORAGE_KEY } from '../../src/themes/appearance';
import definition from '../../src/themes/cupertino-hig';
import cssSource from '../../src/themes/cupertino-hig/theme.css?inline';
import { TELEMETRY_COLOR_KEYS } from '../../src/themes/types';
import { assertThemeContract, contrastRatio, parseRgbTriplet } from '../support/theme-contract';

describe('Cupertino HIG desktop instrument', () => {
  it('uses native toolbar typography, raised segments and opaque data wells in both appearances', () => {
    const parsed = assertThemeContract(definition, cssSource);
    const { rootVars } = parsed;
    expect(definition.order).toBe(40);
    expect(rootVars.get('--sf-radius-panel')).toBe('12px');
    expect(rootVars.get('--sf-radius-dialog')).toBe('16px');
    expect(rootVars.get('--sf-radius-segment')).toBe('8px');
    expect(rootVars.get('--sf-radius-segment-item')).toBe('6px');
    expect(rootVars.get('--sf-segment-padding')).toBe('2px');
    expect(rootVars.get('--sf-font-toolbar')).toMatch(/^-apple-system,/);

    for (const mode of definition.modes) {
      const vars = mode === 'light' ? parsed.lightVars : parsed.darkVars;
      const rgb = (name: string) => parseRgbTriplet(vars.get(name)!, name);
      const swatches = ['--sf-chassis', '--sf-panel', '--primary'].map((name) =>
        '#' + rgb(name).map((channel) => channel.toString(16).padStart(2, '0')).join('').toUpperCase(),
      );
      expect(definition.preview[mode]).toEqual(swatches);
      expect(Number(vars.get('--sf-glass-opacity'))).toBe(0.86);
      expect(vars.get('--sf-topbar-backdrop')).toBe('blur(20px) saturate(150%)');
      expect(contrastRatio(rgb('--sf-topbar-fg'), rgb('--sf-topbar-bg'))).toBeGreaterThan(14);
      expect(vars.get('--sf-shadow-segment-active')).not.toBe('none');
      expect(vars.get('--sf-shadow-tab-active')).not.toBe('none');
      expect(vars.get('--sf-segment-active-bg')).not.toBe(vars.get('--sf-segment-bg'));

      const well = rgb('--sf-well');
      expect(well).toEqual(mode === 'light' ? [255, 255, 255] : [28, 28, 30]);
      expect(rgb('--sf-table-bg')).toEqual(well);
      expect(rgb('--sf-terminal-bg')).toEqual(well);
      for (const key of TELEMETRY_COLOR_KEYS) {
        const ratio = contrastRatio(rgb(`--sf-${key}`), well);
        expect(ratio, `${mode} ${key} trace on well`).toBeGreaterThanOrEqual(6);
      }
    }
  });

  describe('theme picker', () => {
    afterEach(() => {
      cleanup();
      vi.restoreAllMocks();
      localStorage.removeItem(UI_PREFERENCES_STORAGE_KEY);
      restoreUiPreferences();
    });

    it('applies the registered theme and keeps it selected across appearance changes', async () => {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
      await act(async () => {
        render(<App />);
      });
      fireEvent.click(screen.getByLabelText('选择界面主题'));
      const dialog = within(screen.getByRole('dialog', { name: '外观与界面主题' }));
      const option = dialog.getByRole('radio', { name: /Cupertino HIG 原生桌面/ });
      expect(option.getAttribute('aria-checked')).toBe('false');
      fireEvent.click(option);

      function expectSelection(theme: 'light' | 'dark') {
        expect(option.getAttribute('aria-checked')).toBe('true');
        expect(document.documentElement.dataset.uiTheme).toBe('cupertino-hig');
        expect(document.documentElement.dataset.theme).toBe(theme);
        expect(loadUiPreferences()).toEqual({ uiTheme: 'cupertino-hig', theme });
      }
      expectSelection('light');
      fireEvent.click(dialog.getByRole('button', { name: '深色' }));
      expectSelection('dark');
      fireEvent.click(dialog.getByRole('button', { name: '浅色' }));
      expectSelection('light');
    });
  });
});
