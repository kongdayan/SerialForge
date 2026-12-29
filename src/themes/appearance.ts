import { isRegisteredUiTheme } from './registry';
import {
  DEFAULT_UI_PREFERENCES,
  type UiAppearance,
  type UiPreferences,
  type UiThemeId,
} from './types';

export const UI_PREFERENCES_STORAGE_KEY = 'serialforge.uiPreferences.v1';

export function isUiAppearance(value: unknown): value is UiAppearance {
  return value === 'light' || value === 'dark';
}

export function loadUiPreferences(): UiPreferences {
  try {
    const raw = globalThis.localStorage?.getItem(UI_PREFERENCES_STORAGE_KEY);
    if (!raw) return DEFAULT_UI_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<Record<keyof UiPreferences, unknown>>;
    const uiTheme: UiThemeId = isRegisteredUiTheme(parsed?.uiTheme)
      ? parsed.uiTheme
      : DEFAULT_UI_PREFERENCES.uiTheme;
    const theme: UiAppearance = isUiAppearance(parsed?.theme)
      ? parsed.theme
      : DEFAULT_UI_PREFERENCES.theme;
    return { uiTheme, theme };
  } catch {
    return DEFAULT_UI_PREFERENCES;
  }
}

export function saveUiPreferences(prefs: UiPreferences): void {
  try {
    globalThis.localStorage?.setItem(
      UI_PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        uiTheme: isRegisteredUiTheme(prefs.uiTheme) ? prefs.uiTheme : DEFAULT_UI_PREFERENCES.uiTheme,
        theme: isUiAppearance(prefs.theme) ? prefs.theme : DEFAULT_UI_PREFERENCES.theme,
      }),
    );
  } catch {
    /* Ignore private browsing or file:// storage errors */
  }
}

export function syncRootThemeAttributes(uiTheme: UiThemeId, theme: UiAppearance): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const resolvedTheme = isRegisteredUiTheme(uiTheme) ? uiTheme : DEFAULT_UI_PREFERENCES.uiTheme;
  const resolvedMode = isUiAppearance(theme) ? theme : DEFAULT_UI_PREFERENCES.theme;
  root.dataset.uiTheme = resolvedTheme;
  root.dataset.theme = resolvedMode;
  root.style.colorScheme = resolvedMode;
}
