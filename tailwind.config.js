/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        chassis: 'rgb(var(--sf-chassis) / <alpha-value>)',
        well: 'rgb(var(--sf-well) / <alpha-value>)',
        panel: 'rgb(var(--sf-panel) / <alpha-value>)',
        elevated: 'rgb(var(--sf-elevated) / <alpha-value>)',
        bezel: 'rgb(var(--sf-bezel) / <alpha-value>)',
        ink: 'rgb(var(--sf-ink) / <alpha-value>)',
        muted: 'rgb(var(--sf-muted) / <alpha-value>)',
        subtle: 'rgb(var(--sf-subtle) / <alpha-value>)',
        cyan: 'rgb(var(--sf-cyan) / <alpha-value>)',
        amber: 'rgb(var(--sf-amber) / <alpha-value>)',
        emerald: 'rgb(var(--sf-emerald) / <alpha-value>)',
        vermilion: 'rgb(var(--sf-vermilion) / <alpha-value>)',
      },
      fontFamily: {
        sans: [
          'Geist',
          'SF Pro Text',
          '-apple-system',
          'BlinkMacSystemFont',
          'HarmonyOS Sans SC',
          'PingFang SC',
          'Microsoft YaHei',
          'sans-serif',
        ],
        mono: [
          'JetBrains Mono',
          'SF Mono',
          'Berkeley Mono',
          'Menlo',
          'Monaco',
          'Consolas',
          'monospace',
        ],
      },
    },
  },
  plugins: [],
};
