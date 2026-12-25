import { memo } from 'react'
import type { GraffitiPlateDensity, GraffitiPlateVariant } from '../../lib/graffitiPlate'

type PlateTone = 'lime' | 'cyan' | 'pink' | 'violet'

interface ToneVars {
  ink: string
  halo: string
  core: string
}

const TONE: Record<PlateTone, ToneVars> = {
  lime: {
    ink: 'var(--plate-ink-lime)',
    halo: 'var(--plate-halo-lime)',
    core: 'var(--plate-core-lime)',
  },
  cyan: {
    ink: 'var(--plate-ink-cyan)',
    halo: 'var(--plate-halo-cyan)',
    core: 'var(--plate-core-cyan)',
  },
  pink: {
    ink: 'var(--plate-ink-pink)',
    halo: 'var(--plate-halo-pink)',
    core: 'var(--plate-core-pink)',
  },
  violet: {
    ink: 'var(--plate-ink-violet)',
    halo: 'var(--plate-halo-violet)',
    core: 'var(--plate-core-violet)',
  },
}

const MINI_HALFTONE = Array.from({ length: 4 }, (_, row) =>
  Array.from({ length: 5 }, (_, col) => {
    const dist = row * 0.78 + col * 0.56
    const r = Math.max(0.75, 2.35 - dist * 0.36)
    return {
      key: `${row}-${col}`,
      cx: col * 9.5 + (row % 2) * 3.8,
      cy: row * 9.5,
      r: Number(r.toFixed(2)),
      opacity: Number(Math.max(0.18, 0.78 - dist * 0.12).toFixed(2)),
    }
  }),
).flat()

function HalftonePatch({
  tone,
  x,
  y,
  rotate = 0,
}: {
  tone: PlateTone
  x: number
  y: number
  rotate?: number
}) {
  const fill = TONE[tone].ink
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate})`} opacity={0.58}>
      {MINI_HALFTONE.map((d) => (
        <circle key={d.key} cx={d.cx} cy={d.cy} r={d.r} fill={fill} opacity={d.opacity} />
      ))}
    </g>
  )
}

function MiniCrown({
  tone,
  x,
  y,
  rotate = 0,
  scale = 1,
}: {
  tone: PlateTone
  x: number
  y: number
  rotate?: number
  scale?: number
}) {
  const c = TONE[tone]
  const body = 'M 6 24 L 2 8 L 14 16 L 22 3 L 30 16 L 42 8 L 38 24 Z'
  const base = 'M 7 29 Q 22 26 37 29'
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate}) scale(${scale})`}>
      <path d={body} stroke={c.halo} strokeWidth="6.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d={base} stroke={c.halo} strokeWidth="4.8" strokeLinecap="round" />
      <path d={body} stroke={c.ink} strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" opacity={0.78} />
      <path d={base} stroke={c.ink} strokeWidth="1.7" strokeLinecap="round" opacity={0.72} />
      <path
        d={body}
        stroke={c.core}
        strokeWidth="0.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ opacity: 'var(--plate-core-opacity)' }}
      />
      <circle cx="2" cy="3.5" r="1.6" fill={TONE.cyan.ink} opacity={0.78} />
      <circle cx="22" cy="-0.5" r="1.8" fill={TONE.lime.ink} opacity={0.82} />
      <circle cx="42" cy="3.5" r="1.6" fill={TONE.pink.ink} opacity={0.78} />
    </g>
  )
}

function MiniStar({
  tone,
  cx,
  cy,
  size = 11,
  rotate = 0,
}: {
  tone: PlateTone
  cx: number
  cy: number
  size?: number
  rotate?: number
}) {
  const c = TONE[tone]
  const s = size
  const inner = s * 0.27
  const d = `M 0 ${-s} L ${inner} ${-inner} L ${s} 0 L ${inner} ${inner} L 0 ${s} L ${-inner} ${inner} L ${-s} 0 L ${-inner} ${-inner} Z`
  return (
    <g transform={`translate(${cx} ${cy}) rotate(${rotate})`}>
      <path d={d} stroke={c.halo} strokeWidth="4.5" strokeLinejoin="round" />
      <path d={d} fill={c.halo} stroke={c.ink} strokeWidth="1.5" strokeLinejoin="round" opacity={0.82} />
      <path
        d={d}
        stroke={c.core}
        strokeWidth="0.6"
        strokeLinejoin="round"
        style={{ opacity: 'var(--plate-core-opacity)' }}
      />
    </g>
  )
}

function MiniCross({
  tone,
  cx,
  cy,
  size = 8,
  rotate = 0,
}: {
  tone: PlateTone
  cx: number
  cy: number
  size?: number
  rotate?: number
}) {
  const c = TONE[tone]
  return (
    <g transform={`translate(${cx} ${cy}) rotate(${rotate})`}>
      <g stroke={c.halo} strokeWidth="6" strokeLinecap="round">
        <line x1={-size} y1={-size} x2={size} y2={size} />
        <line x1={size} y1={-size} x2={-size} y2={size} />
      </g>
      <g stroke={c.ink} strokeWidth="2.1" strokeLinecap="round" opacity={0.78}>
        <line x1={-size} y1={-size} x2={size} y2={size} />
        <line x1={size} y1={-size} x2={-size} y2={size} />
      </g>
      <g stroke={c.core} strokeWidth="0.7" strokeLinecap="round" style={{ opacity: 'var(--plate-core-opacity)' }}>
        <line x1={-size} y1={-size} x2={size} y2={size} />
        <line x1={size} y1={-size} x2={-size} y2={size} />
      </g>
    </g>
  )
}

function MiniHazard({
  tone,
  x,
  y,
  rotate = -4,
}: {
  tone: PlateTone
  x: number
  y: number
  rotate?: number
}) {
  const c = TONE[tone]
  return (
    <g transform={`translate(${x} ${y}) rotate(${rotate})`}>
      {[0, 10, 20, 30, 40].map((dx) => (
        <g key={dx}>
          <path d={`M ${dx + 7} 0 L ${dx} 11`} stroke={c.halo} strokeWidth="5" strokeLinecap="round" />
          <path d={`M ${dx + 7} 0 L ${dx} 11`} stroke={c.ink} strokeWidth="2.1" strokeLinecap="round" opacity={0.68} />
        </g>
      ))}
    </g>
  )
}

function PaintDrip({
  tone,
  x,
  y1,
  y2,
}: {
  tone: PlateTone
  x: number
  y1: number
  y2: number
}) {
  const c = TONE[tone]
  return (
    <g>
      <line x1={x} y1={y1} x2={x} y2={y2} stroke={c.halo} strokeWidth="4.6" strokeLinecap="round" />
      <line x1={x} y1={y1} x2={x} y2={y2} stroke={c.ink} strokeWidth="1.7" strokeLinecap="round" opacity={0.72} />
      <circle cx={x} cy={y2 + 2.8} r="1.65" fill={c.ink} opacity={0.78} />
    </g>
  )
}

function SplatterCluster({
  tone,
  dots,
}: {
  tone: PlateTone
  dots: ReadonlyArray<readonly [number, number, number, number?]>
}) {
  const fill = TONE[tone].ink
  return (
    <g>
      {dots.map(([cx, cy, r, op = 0.55], idx) => (
        <circle key={idx} cx={cx} cy={cy} r={r} fill={fill} opacity={op} />
      ))}
    </g>
  )
}

/** Variant 0: Acid Lime × Cyber Cyan — diagonal spray slash, crown, halftone & ghost FIT edge */
function VariantZero() {
  const lime = TONE.lime
  const cyan = TONE.cyan
  return (
    <>
      {/* Diagonal broad aerosol sweep behind garment */}
      <path d="M -54 84 Q 68 46, 236 116" stroke={lime.halo} strokeWidth="18" strokeLinecap="round" opacity={0.4} />
      <path d="M -52 84 Q 68 46, 234 116" stroke={lime.ink} strokeWidth="2.4" strokeLinecap="round" opacity={0.44} />
      <path
        d="M -46 96 Q 76 62, 230 128"
        stroke={cyan.ink}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeDasharray="10 7"
        opacity={0.42}
      />
      <PaintDrip tone="lime" x={156} y1={92} y2={114} />
      <PaintDrip tone="cyan" x={22} y1={68} y2={86} />

      {/* Top-right tilted crown */}
      <MiniCrown tone="lime" x={120} y={28} rotate={10} scale={0.84} />

      {/* Bottom-left halftone stencil */}
      <HalftonePatch tone="cyan" x={12} y={190} rotate={-4} />

      {/* Bottom-right ghosted FIT handstyle tag */}
      <g transform="translate(106 196) rotate(-6) scale(0.32)" opacity={0.44}>
        <g stroke={cyan.halo} strokeWidth="13" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 18 58 L 26 16 Q 48 13 66 15 M 22 36 Q 40 34 56 35" />
          <path d="M 80 17 Q 96 14 110 16 M 95 16 L 87 58 M 74 58 Q 88 56 102 57" />
          <path d="M 122 17 Q 148 12 176 15 M 150 15 L 140 59" />
        </g>
        <g stroke={cyan.ink} strokeWidth="4.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 18 58 L 26 16 Q 48 13 66 15 M 22 36 Q 40 34 56 35" />
          <path d="M 80 17 Q 96 14 110 16 M 95 16 L 87 58 M 74 58 Q 88 56 102 57" />
          <path d="M 122 17 Q 148 12 176 15 M 150 15 L 140 59" />
        </g>
        <path d="M 14 72 Q 96 62 178 69" stroke={lime.ink} strokeWidth="3.8" strokeLinecap="round" />
      </g>

      <SplatterCluster
        tone="lime"
        dots={[
          [14, 52, 1.8, 0.55],
          [26, 44, 1.1, 0.45],
          [158, 128, 1.5, 0.52],
          [166, 138, 0.9, 0.4],
          [42, 224, 1.2, 0.42],
        ]}
      />
    </>
  )
}

/** Variant 1: Neon Pink × Electric Violet — sweeping wildstyle arrow, spray cross & hazard ticks */
function VariantOne() {
  const pink = TONE.pink
  const violet = TONE.violet
  const shaft = 'M 10 202 C 44 198, 66 122, 118 96 C 138 86, 152 72, 162 54'
  const head = 'M 139 54 L 164 51 L 157 76'
  const trail = 'M 22 212 C 56 206, 76 136, 124 110'
  return (
    <>
      {/* Diagonal wildstyle arrow behind garment */}
      <g stroke={pink.halo} strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" opacity={0.5}>
        <path d={shaft} />
        <path d={head} />
      </g>
      <path d={trail} stroke={violet.halo} strokeWidth="6" strokeLinecap="round" strokeDasharray="9 6" opacity={0.45} />
      <path d={shaft} stroke={pink.ink} strokeWidth="2.8" strokeLinecap="round" opacity={0.58} />
      <path d={head} stroke={pink.ink} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" opacity={0.62} />
      <path
        d={trail}
        stroke={violet.ink}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeDasharray="9 6"
        opacity={0.55}
      />
      <g
        stroke={pink.core}
        strokeWidth="0.85"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ opacity: 'var(--plate-core-opacity)' }}
      >
        <path d={shaft} />
        <path d={head} />
      </g>
      <circle cx="166" cy="44" r="4" fill={violet.halo} />
      <circle cx="166" cy="44" r="2" fill={violet.ink} opacity={0.82} />

      <PaintDrip tone="pink" x={36} y1={192} y2={212} />
      <PaintDrip tone="violet" x={152} y1={78} y2={96} />

      {/* Top-left spray cross */}
      <MiniCross tone="violet" cx={26} cy={40} size={7.5} rotate={6} />
      <MiniStar tone="pink" cx={48} cy={26} size={6.5} rotate={12} />

      {/* Bottom-right hazard ticks */}
      <MiniHazard tone="pink" x={116} y={214} rotate={-5} />

      <SplatterCluster
        tone="violet"
        dots={[
          [18, 56, 1.5, 0.55],
          [38, 50, 1.0, 0.45],
          [148, 34, 1.7, 0.58],
          [158, 28, 1.0, 0.42],
          [22, 182, 1.3, 0.48],
        ]}
      />
    </>
  )
}

/** Variant 2: Cyber Cyan × Acid Lime — neon zigzag bolt, cropped street seal & twin underlines */
function VariantTwo() {
  const cyan = TONE.cyan
  const lime = TONE.lime
  const zig = 'M 10 54 L 26 34 L 39 51 L 57 30 L 71 48 L 93 33'
  return (
    <>
      {/* Upper-left zigzag lightning */}
      <path d={zig} stroke={cyan.halo} strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" opacity={0.52} />
      <path d={zig} stroke={cyan.ink} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" opacity={0.68} />
      <path
        d={zig}
        stroke={cyan.core}
        strokeWidth="0.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ opacity: 'var(--plate-core-opacity)' }}
      />

      {/* Mid-lower chisel marker underlines behind garment */}
      <path d="M -48 172 Q 84 146, 232 164" stroke={lime.halo} strokeWidth="14" strokeLinecap="round" opacity={0.34} />
      <path d="M -46 172 Q 84 146, 230 164" stroke={lime.ink} strokeWidth="2.2" strokeLinecap="round" opacity={0.46} />
      <path d="M -12 180 Q 92 162, 194 172" stroke={cyan.ink} strokeWidth="1.4" strokeLinecap="round" opacity={0.42} />

      {/* Lower-right cropped circular street seal */}
      <g transform="translate(154 212)" opacity={0.68}>
        <circle cx="0" cy="0" r="44" stroke={cyan.halo} strokeWidth="5.5" strokeDasharray="6 5" opacity={0.5} />
        <circle cx="0" cy="0" r="44" stroke={cyan.ink} strokeWidth="1.5" strokeDasharray="6 5" opacity={0.78} />
        <circle cx="0" cy="0" r="29" stroke={cyan.ink} strokeWidth="1.2" opacity={0.55} />
        <line x1="0" y1="-39" x2="0" y2="-32" stroke={lime.ink} strokeWidth="1.5" />
        <line x1="-39" y1="0" x2="-32" y2="0" stroke={lime.ink} strokeWidth="1.5" />
        <MiniStar tone="lime" cx={-4} cy={-4} size={11} rotate={-8} />
      </g>

      {/* Top-right spark star + drips */}
      <MiniStar tone="lime" cx={154} cy={40} size={8.5} rotate={14} />
      <PaintDrip tone="cyan" x={26} y1={164} y2={184} />

      <SplatterCluster
        tone="cyan"
        dots={[
          [98, 28, 1.5, 0.5],
          [106, 36, 1.0, 0.42],
          [14, 182, 1.6, 0.5],
          [20, 212, 1.1, 0.4],
          [140, 52, 1.2, 0.48],
        ]}
      />
    </>
  )
}

/** Variant 3: Electric Violet × Neon Pink — tilted ghost RAW tag with drips, stars & halftone */
function VariantThree() {
  const violet = TONE.violet
  const pink = TONE.pink
  return (
    <>
      {/* Upper tilted ghost RAW graffiti strokes */}
      <g transform="translate(16 20) rotate(-5) scale(0.72)" opacity={0.48}>
        <g stroke={violet.halo} strokeWidth="12" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 12 58 L 20 16 C 42 13, 58 19, 53 31 C 49 41, 32 42, 17 41 M 34 41 L 56 59" />
          <path d="M 74 59 L 98 15 L 114 58 M 80 43 Q 96 40 111 42" />
          <path d="M 128 16 L 137 58 L 158 29 L 173 58 L 192 15" />
        </g>
        <g stroke={violet.ink} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 12 58 L 20 16 C 42 13, 58 19, 53 31 C 49 41, 32 42, 17 41 M 34 41 L 56 59" />
          <path d="M 74 59 L 98 15 L 114 58 M 80 43 Q 96 40 111 42" />
          <path d="M 128 16 L 137 58 L 158 29 L 173 58 L 192 15" />
        </g>
        <path d="M 10 72 Q 102 61 194 69" stroke={pink.ink} strokeWidth="3.4" strokeLinecap="round" />
      </g>

      {/* Drips falling off tag underline */}
      <PaintDrip tone="pink" x={44} y1={65} y2={86} />
      <PaintDrip tone="violet" x={144} y1={56} y2={76} />

      {/* Subtle mid-right diagonal spray swipe */}
      <path d="M 118 118 Q 162 132, 230 160" stroke={pink.halo} strokeWidth="14" strokeLinecap="round" opacity={0.32} />
      <path d="M 122 120 Q 164 134, 228 160" stroke={pink.ink} strokeWidth="2" strokeLinecap="round" opacity={0.44} />

      {/* Bottom-left twin stars */}
      <MiniStar tone="pink" cx={28} cy={204} size={10} rotate={-10} />
      <MiniStar tone="violet" cx={50} cy={218} size={6.5} rotate={18} />

      {/* Bottom-right halftone cluster */}
      <HalftonePatch tone="pink" x={166} y={226} rotate={180} />

      <SplatterCluster
        tone="pink"
        dots={[
          [20, 88, 1.5, 0.48],
          [32, 96, 1.0, 0.38],
          [160, 86, 1.4, 0.52],
          [18, 182, 1.3, 0.46],
          [66, 212, 1.1, 0.42],
        ]}
      />
    </>
  )
}

/** Variant 4: Acid Lime × Neon Pink — stencil brackets, energetic marker loop & hazard ticks */
function VariantFour() {
  const lime = TONE.lime
  const pink = TONE.pink
  const loop = 'M 18 148 C 12 88, 56 64, 114 74 C 166 84, 174 142, 144 176 C 118 206, 48 208, 22 178'
  return (
    <>
      {/* Street poster corner registration brackets */}
      <g stroke={lime.ink} strokeWidth="1.7" strokeLinecap="square" opacity={0.46}>
        <path d="M 12 28 L 12 14 L 26 14" />
        <path d="M 168 212 L 168 226 L 154 226" />
      </g>

      {/* Loose behind-garment graffiti loop */}
      <path d={loop} stroke={lime.halo} strokeWidth="13" strokeLinecap="round" opacity={0.34} />
      <path d={loop} stroke={lime.ink} strokeWidth="2.1" strokeLinecap="round" opacity={0.44} />
      <path
        d="M 28 186 Q 94 214, 156 184"
        stroke={pink.ink}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeDasharray="8 6"
        opacity={0.48}
      />

      {/* Top-right spray cross & splatter */}
      <MiniCross tone="pink" cx={152} cy={38} size={7.5} rotate={-10} />
      <PaintDrip tone="pink" x={156} y1={164} y2={186} />

      {/* Bottom-left hazard ticks */}
      <MiniHazard tone="lime" x={14} y={214} rotate={-3} />

      <SplatterCluster
        tone="pink"
        dots={[
          [138, 26, 1.6, 0.56],
          [164, 52, 1.2, 0.45],
          [24, 96, 1.4, 0.44],
          [16, 198, 1.1, 0.46],
          [144, 212, 1.5, 0.5],
        ]}
      />
    </>
  )
}

/** Variant 5: Cyber Cyan × Electric Violet — diagonal stencil stripe, crown, halftone & MIX tag */
function VariantFive() {
  const cyan = TONE.cyan
  const violet = TONE.violet
  return (
    <>
      {/* Diagonal bold street stripe from top-right to bottom-left */}
      <path d="M 232 22 L -52 222" stroke={cyan.halo} strokeWidth="20" strokeLinecap="round" opacity={0.36} />
      <path d="M 230 22 L -50 222" stroke={cyan.ink} strokeWidth="2.2" strokeLinecap="round" opacity={0.44} />
      <path d="M 232 36 L -48 236" stroke={violet.ink} strokeWidth="1.5" strokeLinecap="round" opacity={0.46} />

      {/* Top-left mini crown & star */}
      <MiniCrown tone="cyan" x={16} y={24} rotate={-10} scale={0.84} />
      <MiniStar tone="violet" cx={68} cy={26} size={6.5} rotate={10} />

      {/* Top-right halftone cluster */}
      <HalftonePatch tone="violet" x={126} y={16} rotate={4} />

      {/* Bottom-left spray cross & bottom-right ghosted MIX tag */}
      <MiniCross tone="cyan" cx={24} cy={210} size={6.5} rotate={8} />
      <g transform="translate(106 196) rotate(-5) scale(0.32)" opacity={0.44}>
        <g stroke={violet.halo} strokeWidth="13" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 16 58 L 26 16 L 50 45 L 78 14 L 74 58" />
          <path d="M 96 17 Q 112 14 126 16 M 111 16 L 103 58 M 90 58 Q 104 56 118 57" />
          <path d="M 140 16 L 184 58 M 188 15 L 136 59" />
        </g>
        <g stroke={violet.ink} strokeWidth="4.6" strokeLinecap="round" strokeLinejoin="round">
          <path d="M 16 58 L 26 16 L 50 45 L 78 14 L 74 58" />
          <path d="M 96 17 Q 112 14 126 16 M 111 16 L 103 58 M 90 58 Q 104 56 118 57" />
          <path d="M 140 16 L 184 58 M 188 15 L 136 59" />
        </g>
        <path d="M 18 72 Q 104 61 190 70" stroke={cyan.ink} strokeWidth="3.8" strokeLinecap="round" />
      </g>

      <PaintDrip tone="cyan" x={162} y1={210} y2={228} />
      <PaintDrip tone="violet" x={20} y1={174} y2={194} />

      <SplatterCluster
        tone="cyan"
        dots={[
          [16, 62, 1.5, 0.5],
          [164, 90, 1.7, 0.52],
          [156, 100, 1.0, 0.4],
          [34, 212, 1.4, 0.48],
          [86, 224, 1.1, 0.42],
        ]}
      />
    </>
  )
}

export const GarmentGraffitiBackdrop = memo(function GarmentGraffitiBackdrop({
  variant,
  density = 'card',
}: {
  variant: GraffitiPlateVariant
  density?: GraffitiPlateDensity
}) {
  return (
    <svg
      viewBox="0 0 180 240"
      preserveAspectRatio="xMidYMid meet"
      fill="none"
      aria-hidden="true"
      focusable="false"
      data-graffiti-density={density}
      className="garment-graffiti-svg"
    >
      {variant === 0 && <VariantZero />}
      {variant === 1 && <VariantOne />}
      {variant === 2 && <VariantTwo />}
      {variant === 3 && <VariantThree />}
      {variant === 4 && <VariantFour />}
      {variant === 5 && <VariantFive />}
    </svg>
  )
})
