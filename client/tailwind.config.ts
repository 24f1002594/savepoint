import type { Config } from 'tailwindcss';

export default {
  darkMode: ['selector', '[data-theme="dark"]'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        surface: 'var(--surface)',
        'surface-2': 'var(--surface-2)',
        border: 'var(--border)',
        'border-strong': 'var(--border-strong)',
        text: 'var(--text)',
        'text-2': 'var(--text-2)',
        'text-3': 'var(--text-3)',
        accent: 'var(--accent)',
        'accent-hover': 'var(--accent-hover)',
        'accent-soft': 'var(--accent-soft)',
        'state-saved-fg': 'var(--state-saved-fg)',
        'state-saved-bg': 'var(--state-saved-bg)',
        'state-offline-fg': 'var(--state-offline-fg)',
        'state-offline-bg': 'var(--state-offline-bg)',
        'state-attention-fg': 'var(--state-attention-fg)',
        'state-attention-bg': 'var(--state-attention-bg)',
        'state-error-fg': 'var(--state-error-fg)',
        'state-error-bg': 'var(--state-error-bg)',
      },
      fontFamily: {
        sans: ['"Geist Sans"', '"Inter Variable"', 'system-ui', 'sans-serif'],
        mono: ['"Geist Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      borderRadius: {
        control: '8px',
        card: '14px',
        dialog: '20px',
        pill: '999px',
      },
      boxShadow: {
        sm: 'var(--shadow-sm)',
        md: 'var(--shadow-md)',
        lg: 'var(--shadow-lg)',
      },
      transitionTimingFunction: {
        calm: 'cubic-bezier(.2,.8,.2,1)',
      },
    },
  },
  plugins: [],
} satisfies Config;
