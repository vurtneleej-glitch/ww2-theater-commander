/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        terminal: {
          bg: '#0B120E',
          panel: '#111C16',
          panelAlt: '#16241C',
          border: '#243B2E',
          borderStrong: '#345542',
          text: '#D8E6DC',
          muted: '#7C9686',
          naval: '#4DD0E1',
          amber: '#E5A93C',
          alert: '#EF5350',
          land: '#66BB6A',
        },
      },
      fontFamily: {
        mono: [
          'JetBrains Mono',
          'Fira Code',
          'Noto Sans Mono CJK SC',
          'Consolas',
          'monospace',
        ],
      },
      boxShadow: {
        crt: 'inset 0 0 40px rgba(0, 0, 0, 0.45)',
      },
    },
  },
  plugins: [],
};
