import { isRegisteredUiTheme } from './registry';
import {
  DEFAULT_UI_PREFERENCES,
  type UiAppearance,
  type UiPreferences,
  type UiThemeId,
  type UiThemeMode,
} from './types';

export const UI_PREFERENCES_STORAGE_KEY = 'serialforge.uiPreferences.v1';

export function isUiAppearance(value: unknown): value is UiAppearance {
  return value === 'light' || value === 'dark';
}

export function isUiThemeMode(value: unknown): value is UiThemeMode {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function resolveSystemAppearance(): UiAppearance {
  try {
    return globalThis.matchMedia?.('(prefers-color-scheme: dark)')?.matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

export function resolveUiAppearance(mode: UiThemeMode): UiAppearance {
  return mode === 'system' ? resolveSystemAppearance() : mode;
}

export function subscribeSystemAppearance(onChange: (appearance: UiAppearance) => void): () => void {
  try {
    const mql = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mql) return () => {};
    const handler = (event: MediaQueryListEvent) => onChange(event.matches ? 'dark' : 'light');
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', handler);
      return () => mql.removeEventListener('change', handler);
    }
  } catch {
    /* Ignore matchMedia errors in headless or restricted runtimes */
  }
  return () => {};
}

export function loadUiPreferences(): UiPreferences {
  let uiTheme: UiThemeId = DEFAULT_UI_PREFERENCES.uiTheme;
  let theme: UiThemeMode = DEFAULT_UI_PREFERENCES.theme;
  try {
    const raw = globalThis.localStorage?.getItem(UI_PREFERENCES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Record<keyof UiPreferences, unknown>>;
      if (isRegisteredUiTheme(parsed?.uiTheme)) uiTheme = parsed.uiTheme;
      if (isUiThemeMode(parsed?.theme)) theme = parsed.theme;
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
      if (queryMode === 'auto' || queryMode === 'system') theme = 'system';
      else if (isUiThemeMode(queryMode)) theme = queryMode;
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
        theme: isUiThemeMode(prefs.theme) ? prefs.theme : DEFAULT_UI_PREFERENCES.theme,
      }),
    );
  } catch {
    /* Ignore private browsing or file:// storage errors */
  }
}

export function syncRootThemeAttributes(
  uiTheme: UiThemeId,
  theme: UiAppearance,
  themeMode: UiThemeMode = theme,
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const resolvedTheme = isRegisteredUiTheme(uiTheme) ? uiTheme : DEFAULT_UI_PREFERENCES.uiTheme;
  const resolvedMode = isUiAppearance(theme) ? theme : DEFAULT_UI_PREFERENCES.theme;
  root.dataset.uiTheme = resolvedTheme;
  root.dataset.theme = resolvedMode;
  root.dataset.themeMode = isUiThemeMode(themeMode) ? themeMode : resolvedMode;
  root.style.colorScheme = resolvedMode;
}
