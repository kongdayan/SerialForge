import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../src/app/App';
import { useBench } from '../../src/stores/workbench';
import { loadUiPreferences } from '../../src/themes/appearance';
import definition from '../../src/themes/geist-studio';
import cssSource from '../../src/themes/geist-studio/theme.css?inline';
import { TELEMETRY_COLOR_KEYS } from '../../src/themes/types';
import { assertThemeContract, contrastRatio, parseRgbTriplet } from '../support/theme-contract';

describe('Geist Studio', () => {
  it('uses stable controls, pill tabs, opaque chrome and hairline cards', () => {
    const parsed = assertThemeContract(definition, cssSource);
    const { rootVars, lightVars, darkVars } = parsed;
    expect(definition.id).toBe('geist-studio');
    expect(definition.order).toBe(30);
    expect(rootVars.get('--sf-radius-panel')).toBe('10px');
    expect(rootVars.get('--sf-radius-tab')).toBe('999px');
    expect(rootVars.get('--sf-radius-tab-active')).toBe('999px');
    expect(rootVars.get('--sf-radius-button')).toBe('7px');
    expect(rootVars.get('--sf-radius-button-active')).toBe('7px');
    expect(rootVars.get('--sf-border-width')).toBe('1px');
    expect(rootVars.get('--sf-shell-gap')).toBe('6px');
    expect(rootVars.get('--sf-table-row-height')).toBe('30px');

    expect(lightVars.get('--sf-topbar-bg')).toBe('255 255 255');
    expect(lightVars.get('--sf-topbar-fg')).toBe('9 9 11');
    expect(lightVars.get('--sf-footer-bg')).toBe('250 250 250');
    expect(lightVars.get('--sf-shadow-panel')).toBe('0 1px 2px rgb(9 9 11 / 0.04)');
    expect(darkVars.get('--sf-topbar-bg')).toBe('9 9 11');
    expect(darkVars.get('--sf-topbar-fg')).toBe('244 244 245');
    expect(darkVars.get('--sf-shadow-panel')).toBe('0 1px 2px rgb(0 0 0 / 0.24)');

    for (const mode of definition.modes) {
      const vars = mode === 'light' ? lightVars : darkVars;
      expect(vars.get('--sf-glass-opacity')).toBe('1');
      expect(vars.get('--sf-topbar-backdrop')).toBe('none');
      expect(vars.get('--sf-table-column-border')).toBe('0px solid transparent');

      const rgb = (key: string) => parseRgbTriplet(vars.get(key)!, key);
      const swatches = ['--sf-chassis', '--sf-panel', '--primary'].map(
        (key) => '#' + rgb(key).map((channel) => channel.toString(16).padStart(2, '0')).join('').toUpperCase(),
      );
      expect(definition.preview[mode]).toEqual(swatches);
      for (const trace of TELEMETRY_COLOR_KEYS) {
        const ratio = contrastRatio(rgb(`--sf-${trace}`), rgb('--sf-well'));
        expect(ratio, `${mode} ${trace}`).toBeGreaterThanOrEqual(6);
      }
      if (mode === 'dark') {
        expect(contrastRatio(rgb('--primary-foreground'), rgb('--primary'))).toBeGreaterThan(8.5);
      } else {
        expect(contrastRatio(rgb('--muted-foreground'), rgb('--card'))).toBeGreaterThan(7);
      }
    }
  });

  describe('appearance picker', () => {
    afterEach(() => {
      cleanup();
      localStorage.clear();
      vi.restoreAllMocks();
      useBench.setState(useBench.getInitialState(), true);
    });

    it('applies Geist Studio in light mode and keeps it selected in dark mode', async () => {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
      await act(async () => {
        render(<App />);
      });
      fireEvent.click(screen.getByLabelText('选择界面主题'));
      const dialog = within(screen.getByRole('dialog', { name: '外观与界面主题' }));
      const option = dialog.getByRole('radio', { name: /Geist Studio 极简研发/ });
      fireEvent.click(option);

      const root = document.documentElement;
      expect(root.dataset.uiTheme).toBe('geist-studio');
      expect(root.dataset.theme).toBe('light');
      expect(option.getAttribute('aria-checked')).toBe('true');
      expect(loadUiPreferences()).toEqual({ uiTheme: 'geist-studio', theme: 'light' });

      fireEvent.click(dialog.getByRole('button', { name: '深色' }));
      expect(root.dataset.uiTheme).toBe('geist-studio');
      expect(root.dataset.theme).toBe('dark');
      expect(option.getAttribute('aria-checked')).toBe('true');
      expect(loadUiPreferences()).toEqual({ uiTheme: 'geist-studio', theme: 'dark' });
    });
  });
});
