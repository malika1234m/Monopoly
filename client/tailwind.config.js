/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['Fraunces', 'Georgia', 'serif'],
        sans: ['"Plus Jakarta Sans"', '-apple-system', 'BlinkMacSystemFont', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      colors: {
        table: {
          950: '#07100F',
          900: '#0B1615',
          850: '#10201E',
          800: '#152A27',
          700: '#1E3A36',
          600: '#2A4E49',
        },
        brass: {
          300: '#F1D491',
          400: '#E5BE6F',
          500: '#D4A853',
          600: '#B58936',
        },
        ivory: {
          50: '#FDFBF7',
          100: '#F6F2E9',
          200: '#E8E0D0',
        },
      },
      boxShadow: {
        board: '0 24px 64px -16px rgba(0, 0, 0, 0.72), 0 0 0 1px rgba(212, 168, 83, 0.22)',
        panel: '0 12px 32px -12px rgba(0, 0, 0, 0.55)',
      },
    },
  },
  plugins: [],
};
