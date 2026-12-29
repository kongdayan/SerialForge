import type { UiThemeDefinition } from '../types';
import './theme.css';

export default {
  id: 'cupertino-hig',
  shortLabel: '原生',
  label: '原生 · HIG',
  description: 'macOS 原生桌面仪器风格，半透顶栏与内嵌立体分段控件',
  order: 40,
  modes: ['light', 'dark'],
  preview: {
    light: ['#F2F2F7', '#F7F7FA', '#0058BD'],
    dark: ['#111113', '#242426', '#6EB5FF'],
  },
} as const satisfies UiThemeDefinition;
