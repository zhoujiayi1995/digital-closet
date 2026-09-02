import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        base: 'var(--bg-base)',
        elevated: 'var(--bg-elevated)',
        sunken: 'var(--bg-sunken)',
        image: 'var(--bg-image)',
        fg: {
          DEFAULT: 'var(--fg-primary)',
          secondary: 'var(--fg-secondary)',
          tertiary: 'var(--fg-tertiary)',
          inverse: 'var(--fg-inverse)',
        },
        line: {
          DEFAULT: 'var(--line-hairline)',
          strong: 'var(--line-strong)',
        },
        accent: {
          DEFAULT: 'var(--accent)',
          weak: 'var(--accent-weak)',
          alt: 'var(--accent-alt)',
        },
      },
      fontFamily: {
        serif: ['"Songti SC"', '"Noto Serif SC"', 'STSong', 'SimSun', 'serif'],
        sans: ['Inter', '"Noto Sans SC"', '-apple-system', '"PingFang SC"', '"Microsoft YaHei"', 'sans-serif'],
      },
      borderRadius: { none: '0', sm: '2px', md: '4px' },
    },
  },
  plugins: [],
} satisfies Config
