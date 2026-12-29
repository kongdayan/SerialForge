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
  let uiTheme: UiThemeId = DEFAULT_UI_PREFERENCES.uiTheme;
  let theme: UiAppearance = DEFAULT_UI_PREFERENCES.theme;
  try {
    const raw = globalThis.localStorage?.getItem(UI_PREFERENCES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Record<keyof UiPreferences, unknown>>;
      if (isRegisteredUiTheme(parsed?.uiTheme)) uiTheme = parsed.uiTheme;
      if (isUiAppearance(parsed?.theme)) theme = parsed.theme;
    }
  } catch {
    /* Ignore storage access or JSON errors */
  }
  try {
    const search = globalThis.location?.search;
    if (search) {
      const params = new URLSearchParams(search);
      const queryUiTheme = params.get('uiTheme');
      const queryMode = params.get('theme');
      if (isRegisteredUiTheme(queryUiTheme)) uiTheme = queryUiTheme;
      if (isUiAppearance(queryMode)) theme = queryMode;
    }
  } catch {
    /* Ignore URL parse errors */
  }
  return { uiTheme, theme };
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
