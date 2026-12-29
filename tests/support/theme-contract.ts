import postcss from 'postcss';
import { expect } from 'vitest';
import {
  CSS_VALUE_MODE_VARS,
  REQUIRED_THEME_ROOT_VARS,
  RGB_TRIPLET_MODE_VARS,
  type UiThemeDefinition,
  type UiThemeId,
} from '../../src/themes/types';

export type RgbTriplet = readonly [number, number, number];

export function parseRgbTriplet(raw: string, tokenName = 'token'): RgbTriplet {
  const parts = raw.trim().split(/\s+/);
  if (parts.length !== 3) {
    throw new Error(`${tokenName}: expected 3 space-separated RGB integers, got "${raw}"`);
  }
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    throw new Error(`${tokenName}: RGB channel out of 0..255 integer range in "${raw}"`);
  }
  return [nums[0]!, nums[1]!, nums[2]!];
}

function channelLuminance(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance([r, g, b]: RgbTriplet): number {
  return 0.2126 * channelLuminance(r) + 0.7152 * channelLuminance(g) + 0.0722 * channelLuminance(b);
}

export function contrastRatio(a: RgbTriplet, b: RgbTriplet): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

export interface ParsedThemeCss {
  rootVars: Map<string, string>;
  lightVars: Map<string, string>;
  darkVars: Map<string, string>;
}

export function parseAndValidateThemeCss(id: UiThemeId, cssSource: string): ParsedThemeCss {
  expect(cssSource).not.toMatch(/!important/i);
  expect(cssSource).not.toMatch(/https?:\/\//i);

  const ast = postcss.parse(cssSource);
  const rootSelector = `:root[data-ui-theme='${id}']`;
  const lightSelector = `:root[data-ui-theme='${id}'][data-theme='light']`;
  const darkSelector = `:root[data-ui-theme='${id}'][data-theme='dark']`;
  const allowedSelectors = new Set([rootSelector, lightSelector, darkSelector]);

  const rootVars = new Map<string, string>();
  const lightVars = new Map<string, string>();
  const darkVars = new Map<string, string>();

  ast.walkAtRules((atRule) => {
    throw new Error(`Theme "${id}" must not declare @${atRule.name} rules in theme.css`);
  });

  ast.walkRules((rule) => {
    const normalized = rule.selector.replace(/"/g, "'").trim();
    if (!allowedSelectors.has(normalized)) {
      throw new Error(
        `Theme "${id}" contains disallowed selector "${rule.selector}". Allowed: ${[...allowedSelectors].join(', ')}`,
      );
    }
    const bucket =
      normalized === rootSelector ? rootVars : normalized === lightSelector ? lightVars : darkVars;
    rule.walkDecls((decl) => {
      if (!decl.prop.startsWith('--')) {
        throw new Error(
          `Theme "${id}" must only declare CSS custom properties, found "${decl.prop}" in "${rule.selector}"`,
        );
      }
      if (decl.important) {
        throw new Error(`Theme "${id}" must not use !important on "${decl.prop}"`);
      }
      bucket.set(decl.prop, decl.value.trim());
    });
  });

  for (const prop of REQUIRED_THEME_ROOT_VARS) {
    const val = rootVars.get(prop);
    if (!val) {
      throw new Error(`Theme "${id}" root block is missing required variable "${prop}"`);
    }
  }
  expect(rootVars.get('--sf-log-row-height')).toBe('24px');

  for (const [mode, vars] of [
    ['light', lightVars],
    ['dark', darkVars],
  ] as const) {
    for (const prop of RGB_TRIPLET_MODE_VARS) {
      const val = vars.get(prop);
      if (!val) {
        throw new Error(`Theme "${id}" [${mode}] is missing required RGB variable "${prop}"`);
      }
      parseRgbTriplet(val, `${id}[${mode}] ${prop}`);
    }
    for (const prop of CSS_VALUE_MODE_VARS) {
      const val = vars.get(prop);
      if (!val) {
        throw new Error(`Theme "${id}" [${mode}] is missing required CSS variable "${prop}"`);
      }
    }

    const rgb = (prop: (typeof RGB_TRIPLET_MODE_VARS)[number]) =>
      parseRgbTriplet(vars.get(prop)!, `${id}[${mode}] ${prop}`);

    const pairs: ReadonlyArray<
      readonly [(typeof RGB_TRIPLET_MODE_VARS)[number], (typeof RGB_TRIPLET_MODE_VARS)[number], number]
    > = [
      ['--foreground', '--background', 7.0],
      ['--card-foreground', '--card', 7.0],
      ['--popover-foreground', '--popover', 7.0],
      ['--muted-foreground', '--card', 4.5],
      ['--muted-foreground', '--sf-well', 4.5],
      ['--primary-foreground', '--primary', 4.5],
      ['--secondary-foreground', '--secondary', 4.5],
      ['--accent-foreground', '--accent', 4.5],
      ['--destructive-foreground', '--destructive', 4.5],
      ['--sf-topbar-fg', '--sf-topbar-bg', 7.0],
      ['--sf-topbar-button-fg', '--sf-topbar-button-bg', 4.5],
      ['--sf-footer-fg', '--sf-footer-bg', 4.5],
      ['--sf-input-fg', '--sf-input-bg', 7.0],
      ['--sf-table-header-fg', '--sf-table-header-bg', 4.5],
      ['--sf-tab-active-fg', '--sf-tab-active-bg', 4.5],
      ['--sf-segment-active-fg', '--sf-segment-active-bg', 4.5],
      ['--sf-terminal-fg', '--sf-terminal-bg', 7.0],
      ['--sf-terminal-dark-fg', '--sf-terminal-dark-bg', 7.0],
      ['--sf-cyan', '--sf-well', 4.5],
      ['--sf-emerald', '--sf-well', 4.5],
      ['--sf-amber', '--sf-well', 4.5],
      ['--sf-vermilion', '--sf-well', 4.5],
      ['--sf-violet', '--sf-well', 4.5],
    ];

    for (const [fg, bg, minRatio] of pairs) {
      const actual = contrastRatio(rgb(fg), rgb(bg));
      if (actual < minRatio) {
        throw new Error(
          `Theme "${id}" [${mode}] failed WCAG contrast for ${fg} on ${bg}: got ${actual.toFixed(2)}:1, required >= ${minRatio}:1`,
        );
      }
    }
  }

  return { rootVars, lightVars, darkVars };
}

export function assertThemeContract(definition: UiThemeDefinition, cssSource: string): ParsedThemeCss {
  expect(definition.modes).toEqual(['light', 'dark']);
  expect(definition.label.trim().length).toBeGreaterThan(2);
  expect(definition.description.trim().length).toBeGreaterThan(4);
  for (const mode of ['light', 'dark'] as const) {
    expect(definition.preview[mode]).toHaveLength(3);
    for (const hex of definition.preview[mode]) {
      expect(hex).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
  }
  return parseAndValidateThemeCss(definition.id, cssSource);
}
