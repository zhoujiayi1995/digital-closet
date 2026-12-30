import type { Config } from 'tailwindcss'

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        outer: 'var(--bg-outer)',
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
          hard: 'var(--border-hard)',
        },
        accent: {
          DEFAULT: 'var(--accent)',
          fg: 'var(--accent-fg)',
          weak: 'var(--accent-weak)',
          violet: 'var(--accent-violet)',
          'violet-weak': 'var(--accent-violet-weak)',
          'violet-ink': 'var(--accent-violet-ink)',
          alt: 'var(--accent-alt)',
        },
        success: 'var(--semantic-success)',
        warning: 'var(--semantic-warning)',
        danger: 'var(--semantic-danger)',
        'danger-muted': 'color-mix(in srgb, var(--semantic-danger) 45%, var(--fg-secondary))',
        info: 'var(--semantic-info)',
        band: {
          frigid: 'var(--band-frigid)',
          cold: 'var(--band-cold)',
          cool: 'var(--band-cool)',
          mild: 'var(--band-mild)',
          warm: 'var(--band-warm)',
          hot: 'var(--band-hot)',
          sweltering: 'var(--band-sweltering)',
        },
      },
      fontFamily: {
        display: ['Archivo', '"PingFang SC"', '"Noto Sans SC"', '-apple-system', 'sans-serif'],
        sans: ['"PingFang SC"', '"Noto Sans SC"', '-apple-system', '"Microsoft YaHei"', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      fontSize: {
        display: [
          'var(--text-display-size)',
          {
            lineHeight: 'var(--text-display-leading)',
            letterSpacing: 'var(--text-display-tracking)',
            fontWeight: 'var(--text-display-weight)',
          },
        ],
        h1: [
          'var(--text-h1-size)',
          {
            lineHeight: 'var(--text-h1-leading)',
            letterSpacing: 'var(--text-h1-tracking)',
            fontWeight: 'var(--text-h1-weight)',
          },
        ],
        h2: [
          'var(--text-h2-size)',
          {
            lineHeight: 'var(--text-h2-leading)',
            letterSpacing: 'var(--text-h2-tracking)',
            fontWeight: 'var(--text-h2-weight)',
          },
        ],
        h3: [
          'var(--text-h3-size)',
          {
            lineHeight: 'var(--text-h3-leading)',
            letterSpacing: 'var(--text-h3-tracking)',
            fontWeight: 'var(--text-h3-weight)',
          },
        ],
        body: ['var(--text-body-size)', { lineHeight: 'var(--text-body-leading)' }],
        'body-sm': ['var(--text-body-sm-size)', { lineHeight: 'var(--text-body-sm-leading)' }],
        caption: [
          'var(--text-caption-size)',
          { lineHeight: 'var(--text-caption-leading)', letterSpacing: 'var(--text-caption-tracking)' },
        ],
        label: [
          'var(--text-label-size)',
          { lineHeight: 'var(--text-label-leading)', letterSpacing: 'var(--text-label-tracking)', fontWeight: '700' },
        ],
        micro: [
          'var(--text-micro-size)',
          { lineHeight: 'var(--text-micro-leading)', letterSpacing: 'var(--text-micro-tracking)', fontWeight: '700' },
        ],
        metric: [
          'var(--text-metric-size)',
          {
            lineHeight: 'var(--text-metric-leading)',
            letterSpacing: 'var(--text-metric-tracking)',
            fontWeight: 'var(--text-metric-weight)',
          },
        ],
      },
      borderRadius: {
        none: '0px',
        sm: 'var(--radius-sm)',
        md: 'var(--radius-md)',
        lg: 'var(--radius-lg)',
        xl: 'var(--radius-xl)',
        full: '9999px',
      },
      boxShadow: {
        sm: 'var(--shadow-sm)',
        md: 'var(--shadow-md)',
        hard: 'var(--shadow-hard)',
        'hard-sm': 'var(--shadow-hard-sm)',
        'hard-accent': 'var(--shadow-hard-accent)',
        'hard-violet': 'var(--shadow-hard-violet)',
        none: 'none',
      },
      spacing: {
        section: 'var(--space-7)',
      },
    },
  },
  plugins: [],
} satisfies Config
