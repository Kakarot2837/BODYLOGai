/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./src/**/*.{js,jsx,ts,tsx}'],
  presets: [require('nativewind/preset')],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        bg: '#09090B',
        surface: '#111114',
        surfaceElevated: '#18181C',
        border: '#27272A',
        textPrimary: '#FAFAFA',
        textSecondary: '#A1A1AA',
        textMuted: '#71717A',
        accent: '#E4E4E7',
        emeraldAccent: '#10B981',
        danger: '#EF4444',
      },
    },
  },
  plugins: [],
};
