import type { UiThemeDefinition } from '../types';
import './theme.css';

export default {
  id: 'geist-studio',
  label: 'Geist Studio 极简研发',
  description: 'Linear / Vercel Geist 现代极简研发工作台，1px 精密细线与微阴影层次',
  order: 30,
  modes: ['light', 'dark'],
  preview: {
    light: ['#F4F4F5', '#FFFFFF', '#1D4ED8'],
    dark: ['#09090B', '#141418', '#77B1FF'],
  },
} as const satisfies UiThemeDefinition;
