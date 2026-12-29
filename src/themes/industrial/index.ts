import type { UiThemeDefinition } from '../types';
import './theme.css';

export default {
  id: 'industrial',
  label: 'Industrial 工业经典',
  description: '经典 PuTTY / minicom 零圆角高密度串口仪器界面',
  order: 10,
  modes: ['light', 'dark'],
  preview: {
    light: ['#D6D9DE', '#ECEEF1', '#004A99'],
    dark: ['#0C0F12', '#14191F', '#4CA6FF'],
  },
} as const satisfies UiThemeDefinition;
