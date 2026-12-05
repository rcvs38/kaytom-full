/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        brand: {
          DEFAULT: '#22C55E',
          hover: '#16A34A',
          soft: '#86EFAC',
          dark: '#15803D',
        },
        surface: 'rgb(var(--surface) / <alpha-value>)',
        panel: 'rgb(var(--panel) / <alpha-value>)',
        ink: 'rgb(var(--ink) / <alpha-value>)',
        muted: 'rgb(var(--muted) / <alpha-value>)',
        line: 'rgb(var(--line) / <alpha-value>)',
        bubble: 'rgb(var(--bubble) / <alpha-value>)',
        hoverbg: 'rgb(var(--hoverbg) / <alpha-value>)',
      },
      boxShadow: {
        soft: '0 10px 30px -12px rgba(34, 197, 94, 0.25)',
        card: '0 4px 20px -6px rgba(0, 0, 0, 0.5)',
      },
      keyframes: {
        'fade-in': { from: { opacity: '0' }, to: { opacity: '1' } },
        'slide-up': {
          from: { opacity: '0', transform: 'translateY(12px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        'bubble-in': {
          from: { opacity: '0', transform: 'translateY(8px) scale(0.98)' },
          to: { opacity: '1', transform: 'translateY(0) scale(1)' },
        },
        'pulse-dot': {
          '0%, 60%, 100%': { transform: 'translateY(0)', opacity: '0.45' },
          '30%': { transform: 'translateY(-4px)', opacity: '1' },
        },
      },
      animation: {
        'fade-in': 'fade-in 180ms ease-out',
        'slide-up': 'slide-up 220ms ease-out',
        'bubble-in': 'bubble-in 180ms ease-out',
        'pulse-dot': 'pulse-dot 1.1s infinite ease-in-out',
      },
    },
  },
  plugins: [],
}
