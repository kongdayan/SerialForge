import type { UiThemeDefinition } from '../types';
import './theme.css';

export default {
  id: 'cupertino-hig',
  label: 'Cupertino HIG 原生桌面',
  description: 'Apple macOS 精密桌面仪器风格，半透毛玻璃顶栏、内嵌分段控件与高对比数据画布',
  order: 40,
  modes: ['light', 'dark'],
  preview: {
    light: ['#F2F2F7', '#F7F7FA', '#0058BD'],
    dark: ['#111113', '#242426', '#6EB5FF'],
  },
} as const satisfies UiThemeDefinition;
