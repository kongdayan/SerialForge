import type { UiThemeDefinition } from '../types';
import './theme.css';

export default {
  id: 'industrial',
  shortLabel: '工业',
  label: '工业 · IND',
  description: '零圆角高密度串口仪器界面（借鉴 PuTTY / minicom）',
  order: 10,
  modes: ['light', 'dark'],
  preview: {
    light: ['#D6D9DE', '#ECEEF1', '#004A99'],
    dark: ['#0C0F12', '#14191F', '#4CA6FF'],
  },
} as const satisfies UiThemeDefinition;
