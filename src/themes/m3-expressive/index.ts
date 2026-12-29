import type { UiThemeDefinition } from '../types';
import './theme.css';

export default {
  id: 'm3-expressive',
  label: 'M3 Expressive 灵动表现',
  description: 'Google Material 3 Expressive 动态色调层级与弹性形态变换主题',
  order: 20,
  modes: ['light', 'dark'],
  preview: {
    light: ['#F7F2FA', '#F2ECF7', '#5B35AE'],
    dark: ['#131118', '#201B28', '#D1BCFF'],
  },
} as const satisfies UiThemeDefinition;
