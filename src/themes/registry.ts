import { UI_THEME_IDS, type UiThemeDefinition, type UiThemeId } from './types';

const modules = import.meta.glob<UiThemeDefinition>('./*/index.ts', {
  eager: true,
  import: 'default',
});

function loadThemes(): readonly UiThemeDefinition[] {
  const seenIds = new Set<string>();
  const seenOrders = new Set<number>();
  const list: UiThemeDefinition[] = [];

  for (const [path, def] of Object.entries(modules)) {
    const dirMatch = /^\.\/([^/]+)\/index\.ts$/.exec(path);
    const dirName = dirMatch?.[1];
    if (!def || !dirName || def.id !== dirName) {
      throw new Error(`Theme directory "${path}" does not match definition id "${def?.id}"`);
    }
    if (!(UI_THEME_IDS as readonly string[]).includes(def.id)) {
      throw new Error(`Unsupported theme id "${def.id}"`);
    }
    if (seenIds.has(def.id)) {
      throw new Error(`Duplicate theme id "${def.id}"`);
    }
    if (seenOrders.has(def.order)) {
      throw new Error(`Duplicate theme order "${def.order}" on "${def.id}"`);
    }
    if (def.modes[0] !== 'light' || def.modes[1] !== 'dark') {
      throw new Error(`Theme "${def.id}" must support both light and dark modes`);
    }
    seenIds.add(def.id);
    seenOrders.add(def.order);
    list.push(def);
  }

  list.sort((a, b) => a.order - b.order);
  if (!list.some((t) => t.id === 'industrial')) {
    throw new Error('Missing mandatory reference theme "industrial"');
  }
  return Object.freeze(list);
}

export const uiThemes = loadThemes();

export function isRegisteredUiTheme(id: unknown): id is UiThemeId {
  return typeof id === 'string' && uiThemes.some((t) => t.id === id);
}

export function getUiTheme(id: string): UiThemeDefinition {
  return uiThemes.find((t) => t.id === id) ?? uiThemes.find((t) => t.id === 'industrial')!;
}
