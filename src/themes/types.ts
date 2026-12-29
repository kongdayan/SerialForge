export const UI_THEME_IDS = [
  'industrial',
  'm3-expressive',
  'geist-studio',
  'cupertino-hig',
] as const;

export type UiThemeId = (typeof UI_THEME_IDS)[number];

export type UiAppearance = 'light' | 'dark';
export type UiThemeMode = UiAppearance | 'system';

export interface UiThemeDefinition {
  readonly id: UiThemeId;
  readonly shortLabel: string;
  readonly label: string;
  readonly description: string;
  readonly order: number;
  readonly modes: readonly ['light', 'dark'];
  readonly preview: Readonly<{
    light: readonly [string, string, string];
    dark: readonly [string, string, string];
  }>;
}

export interface UiPreferences {
  readonly uiTheme: UiThemeId;
  readonly theme: UiThemeMode;
}

export const DEFAULT_UI_PREFERENCES = {
  uiTheme: 'industrial',
  theme: 'light',
} as const satisfies UiPreferences;

export const TELEMETRY_COLOR_KEYS = ['cyan', 'emerald', 'amber', 'vermilion', 'violet'] as const;
export type TelemetryColorKey = (typeof TELEMETRY_COLOR_KEYS)[number];

export function resolveTelemetryColorKey(color: string | undefined, fallbackIndex = 0): TelemetryColorKey {
  if (color && (TELEMETRY_COLOR_KEYS as readonly string[]).includes(color)) {
    return color as TelemetryColorKey;
  }
  return TELEMETRY_COLOR_KEYS[Math.abs(fallbackIndex) % TELEMETRY_COLOR_KEYS.length]!;
}

/**
 * Mode-independent structural, geometric, typographic, density & motion tokens
 * declared on `:root[data-ui-theme='<id>']`.
 */
export const REQUIRED_THEME_ROOT_VARS = [
  '--radius',
  '--sf-radius-none',
  '--sf-radius-xs',
  '--sf-radius-sm',
  '--sf-radius-md',
  '--sf-radius-lg',
  '--sf-radius-xl',
  '--sf-radius-full',
  '--sf-radius-panel',
  '--sf-radius-dialog',
  '--sf-radius-control',
  '--sf-radius-input',
  '--sf-radius-button',
  '--sf-radius-button-active',
  '--sf-radius-badge',
  '--sf-radius-segment',
  '--sf-radius-segment-item',
  '--sf-radius-tab',
  '--sf-radius-tab-active',
  '--sf-radius-rail-section',
  '--sf-border-width',
  '--sf-divider-width',
  '--sf-focus-width',
  '--sf-focus-offset',
  '--sf-font-sans',
  '--sf-font-mono',
  '--sf-font-toolbar',
  '--sf-font-data',
  '--sf-font-canvas',
  '--sf-text-xs',
  '--sf-text-sm',
  '--sf-text-base',
  '--sf-text-title',
  '--sf-text-dialog-title',
  '--sf-weight-normal',
  '--sf-weight-medium',
  '--sf-weight-semibold',
  '--sf-weight-title',
  '--sf-leading-tight',
  '--sf-leading-normal',
  '--sf-tracking-label',
  '--sf-tracking-title',
  '--sf-icon-size',
  '--sf-icon-size-sm',
  '--sf-icon-stroke',
  '--sf-shell-padding',
  '--sf-shell-gap',
  '--sf-rail-padding',
  '--sf-rail-gap',
  '--sf-rail-section-padding',
  '--sf-panel-padding',
  '--sf-control-height-xs',
  '--sf-control-height-sm',
  '--sf-control-height',
  '--sf-control-padding-xs',
  '--sf-control-padding-sm',
  '--sf-control-padding',
  '--sf-topbar-height',
  '--sf-modulebar-height',
  '--sf-toolbar-height',
  '--sf-panel-header-height',
  '--sf-footer-height',
  '--sf-table-row-height',
  '--sf-table-cell-padding-x',
  '--sf-table-cell-padding-y',
  '--sf-log-row-height',
  '--sf-tab-indicator-height',
  '--sf-segment-padding',
  '--sf-segment-gap',
  '--sf-scrollbar-width',
  '--sf-scrollbar-radius',
  '--sf-duration-instant',
  '--sf-duration-fast',
  '--sf-duration-normal',
  '--sf-duration-emphasis',
  '--sf-ease-standard',
  '--sf-ease-enter',
  '--sf-ease-exit',
  '--sf-ease-spring',
  '--sf-press-scale',
  '--sf-hover-translate-y',
] as const;

/**
 * Space-separated sRGB integer triplet tokens ("R G B") required on BOTH
 * `:root[data-ui-theme='<id>'][data-theme='light']` and `[data-theme='dark']`.
 */
export const RGB_TRIPLET_MODE_VARS = [
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--popover',
  '--popover-foreground',
  '--primary',
  '--primary-foreground',
  '--secondary',
  '--secondary-foreground',
  '--muted',
  '--muted-foreground',
  '--accent',
  '--accent-foreground',
  '--destructive',
  '--destructive-foreground',
  '--success',
  '--success-foreground',
  '--warning',
  '--warning-foreground',
  '--info',
  '--info-foreground',
  '--border',
  '--input',
  '--ring',
  '--sf-chassis',
  '--sf-well',
  '--sf-panel',
  '--sf-elevated',
  '--sf-bezel',
  '--sf-ink',
  '--sf-muted',
  '--sf-subtle',
  '--sf-cyan',
  '--sf-amber',
  '--sf-emerald',
  '--sf-vermilion',
  '--sf-violet',
  '--sf-surface',
  '--sf-surface-dim',
  '--sf-surface-bright',
  '--sf-surface-container-lowest',
  '--sf-surface-container-low',
  '--sf-surface-container',
  '--sf-surface-container-high',
  '--sf-surface-container-highest',
  '--sf-on-surface',
  '--sf-on-surface-variant',
  '--sf-primary-container',
  '--sf-on-primary-container',
  '--sf-secondary-container',
  '--sf-on-secondary-container',
  '--sf-tertiary',
  '--sf-on-tertiary',
  '--sf-tertiary-container',
  '--sf-on-tertiary-container',
  '--sf-topbar-bg',
  '--sf-topbar-fg',
  '--sf-topbar-muted',
  '--sf-topbar-border',
  '--sf-topbar-button-bg',
  '--sf-topbar-button-fg',
  '--sf-topbar-button-border',
  '--sf-topbar-button-hover',
  '--sf-footer-bg',
  '--sf-footer-fg',
  '--sf-footer-muted',
  '--sf-footer-border',
  '--sf-footer-emphasis',
  '--sf-rail-bg',
  '--sf-rail-border',
  '--sf-rail-section-bg',
  '--sf-rail-section-border',
  '--sf-panel-bg',
  '--sf-panel-border',
  '--sf-panel-header-bg',
  '--sf-panel-header-border',
  '--sf-tabs-bg',
  '--sf-tabs-border',
  '--sf-tab-fg',
  '--sf-tab-hover-bg',
  '--sf-tab-active-bg',
  '--sf-tab-active-fg',
  '--sf-tab-active-border',
  '--sf-segment-bg',
  '--sf-segment-border',
  '--sf-segment-item-fg',
  '--sf-segment-active-bg',
  '--sf-segment-active-fg',
  '--sf-button-border',
  '--sf-button-hover-bg',
  '--sf-button-pressed-bg',
  '--sf-button-selected-bg',
  '--sf-button-selected-fg',
  '--sf-button-selected-border',
  '--sf-input-bg',
  '--sf-input-fg',
  '--sf-input-border',
  '--sf-badge-bg',
  '--sf-badge-fg',
  '--sf-badge-border',
  '--sf-table-bg',
  '--sf-table-header-bg',
  '--sf-table-header-fg',
  '--sf-table-header-border',
  '--sf-table-row-border',
  '--sf-table-value',
  '--sf-table-alarm-fg',
  '--sf-terminal-bg',
  '--sf-terminal-fg',
  '--sf-terminal-muted',
  '--sf-terminal-rx',
  '--sf-terminal-tx',
  '--sf-terminal-event',
  '--sf-terminal-divider',
  '--sf-terminal-dark-bg',
  '--sf-terminal-dark-fg',
  '--sf-terminal-dark-muted',
  '--sf-terminal-dark-rx',
  '--sf-terminal-dark-tx',
  '--sf-terminal-dark-event',
  '--sf-terminal-dark-divider',
] as const;

/**
 * Complete CSS expression tokens (shadows, translucency, filters, composite borders)
 * required on BOTH Light and Dark mode blocks.
 */
export const CSS_VALUE_MODE_VARS = [
  '--sf-shadow-control',
  '--sf-shadow-control-hover',
  '--sf-shadow-control-active',
  '--sf-shadow-panel',
  '--sf-shadow-popover',
  '--sf-shadow-dialog',
  '--sf-shadow-inset',
  '--sf-shadow-segment-active',
  '--sf-shadow-tab-active',
  '--sf-topbar-shadow',
  '--sf-rail-section-shadow',
  '--sf-glass-opacity',
  '--sf-topbar-backdrop',
  '--sf-backdrop',
  '--sf-rail-heading-border',
  '--sf-table-column-border',
  '--sf-table-stripe',
  '--sf-table-hover',
  '--sf-table-alarm-bg',
  '--sf-terminal-hover',
  '--sf-terminal-selected',
  '--sf-terminal-dark-hover',
  '--sf-terminal-dark-selected',
] as const;

export const REQUIRED_THEME_MODE_VARS = [
  ...RGB_TRIPLET_MODE_VARS,
  ...CSS_VALUE_MODE_VARS,
] as const;
