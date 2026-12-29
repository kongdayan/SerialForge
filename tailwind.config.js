/** @type {import('tailwindcss').Config} */
const rgb = (name) => `rgb(var(--${name}) / <alpha-value>)`;

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: ['selector', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        background: rgb('background'),
        foreground: rgb('foreground'),
        card: {
          DEFAULT: rgb('card'),
          foreground: rgb('card-foreground'),
        },
        popover: {
          DEFAULT: rgb('popover'),
          foreground: rgb('popover-foreground'),
        },
        primary: {
          DEFAULT: rgb('primary'),
          foreground: rgb('primary-foreground'),
        },
        secondary: {
          DEFAULT: rgb('secondary'),
          foreground: rgb('secondary-foreground'),
        },
        muted: {
          DEFAULT: rgb('muted'),
          foreground: rgb('muted-foreground'),
        },
        accent: {
          DEFAULT: rgb('accent'),
          foreground: rgb('accent-foreground'),
        },
        destructive: {
          DEFAULT: rgb('destructive'),
          foreground: rgb('destructive-foreground'),
        },
        success: {
          DEFAULT: rgb('success'),
          foreground: rgb('success-foreground'),
        },
        warning: {
          DEFAULT: rgb('warning'),
          foreground: rgb('warning-foreground'),
        },
        info: {
          DEFAULT: rgb('info'),
          foreground: rgb('info-foreground'),
        },
        border: rgb('border'),
        input: rgb('input'),
        ring: rgb('ring'),

        // Telemetry & instrument surface compatibility tokens
        chassis: rgb('sf-chassis'),
        well: rgb('sf-well'),
        panel: rgb('sf-panel'),
        elevated: rgb('sf-elevated'),
        bezel: rgb('sf-bezel'),
        ink: rgb('sf-ink'),
        subtle: rgb('sf-subtle'),
        cyan: rgb('sf-cyan'),
        amber: rgb('sf-amber'),
        emerald: rgb('sf-emerald'),
        vermilion: rgb('sf-vermilion'),
        violet: rgb('sf-violet'),
      },
      borderRadius: {
        none: 'var(--sf-radius-none)',
        xs: 'var(--sf-radius-xs)',
        sm: 'var(--sf-radius-sm)',
        md: 'var(--sf-radius-md)',
        lg: 'var(--sf-radius-lg)',
        xl: 'var(--sf-radius-xl)',
        panel: 'var(--sf-radius-panel)',
        control: 'var(--sf-radius-control)',
        button: 'var(--sf-radius-button)',
        input: 'var(--sf-radius-input)',
        badge: 'var(--sf-radius-badge)',
        dialog: 'var(--sf-radius-dialog)',
      },
      boxShadow: {
        control: 'var(--sf-shadow-control)',
        panel: 'var(--sf-shadow-panel)',
        popover: 'var(--sf-shadow-popover)',
        dialog: 'var(--sf-shadow-dialog)',
      },
      fontFamily: {
        sans: ['var(--sf-font-sans)'],
        mono: ['var(--sf-font-mono)'],
      },
    },
  },
  plugins: [],
};
