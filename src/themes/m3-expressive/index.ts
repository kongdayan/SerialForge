import type { UiThemeDefinition } from '../types';
import './theme.css';

export default {
  id: 'm3-expressive',
  shortLabel: 'M3',
  label: '灵动 · M3',
  description: 'Material 3 Expressive 动态色调层级与弹性形态变换',
  order: 20,
  modes: ['light', 'dark'],
  preview: {
    light: ['#F7F2FA', '#F2ECF7', '#5B35AE'],
    dark: ['#131118', '#201B28', '#D1BCFF'],
  },
} as const satisfies UiThemeDefinition;
