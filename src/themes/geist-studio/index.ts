import type { UiThemeDefinition } from '../types';
import './theme.css';

export default {
  id: 'geist-studio',
  shortLabel: '极简',
  label: '极简 · Geist',
  description: 'Linear / Geist 现代极简工作台，1px 精密细线与微阴影',
  order: 30,
  modes: ['light', 'dark'],
  preview: {
    light: ['#F4F4F5', '#FFFFFF', '#1D4ED8'],
    dark: ['#09090B', '#141418', '#77B1FF'],
  },
} as const satisfies UiThemeDefinition;
