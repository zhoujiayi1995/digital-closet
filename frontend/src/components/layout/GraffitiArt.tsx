import { useId } from 'react'

export type GraffitiWord = 'OOTD' | 'MIX' | 'FIT' | 'RAW'
export type NeonTone = 'lime' | 'pink' | 'cyan' | 'violet'

interface NeonPalette {
  tube: string
  core: string
  halo: string
}

export const NEON_MAP: Record<NeonTone, NeonPalette> = {
  lime: {
    tube: 'var(--neon-lime)',
    core: 'var(--neon-lime-core)',
    halo: 'var(--neon-lime-halo)',
  },
  pink: {
    tube: 'var(--neon-pink)',
    core: 'var(--neon-pink-core)',
    halo: 'var(--neon-pink-halo)',
  },
  cyan: {
    tube: 'var(--neon-cyan)',
    core: 'var(--neon-cyan-core)',
    halo: 'var(--neon-cyan-halo)',
  },
  violet: {
    tube: 'var(--neon-violet)',
    core: 'var(--neon-violet-core)',
    halo: 'var(--neon-violet-halo)',
  },
}

interface TagPaths {
  strokes: string[]
  underline: string
  underlineSub?: string
  drips: { x: number; y1: number; y2: number }[]
}

const TAG_PATHS: Record<GraffitiWord, TagPaths> = {
  OOTD: {
    strokes: [
      'M 28 18 C 12 20, 10 56, 26 60 C 44 63, 52 26, 35 17 C 31 15, 25 16, 22 20',
      'M 76 16 C 59 19, 57 56, 74 60 C 92 63, 99 24, 83 16 C 79 14, 73 15, 70 19',
      'M 104 20 Q 124 14 146 16 M 126 17 L 118 61',
      'M 157 17 L 150 60 M 153 20 C 178 14, 198 25, 192 43 C 187 58, 166 62, 149 59',
    ],
    underline: 'M 16 74 Q 108 63 202 70',
    underlineSub: 'M 64 81 Q 126 76 176 79',
    drips: [
      { x: 36, y1: 60, y2: 71 },
      { x: 152, y1: 60, y2: 77 },
      { x: 189, y1: 48, y2: 63 },
    ],
  },
  MIX: {
    strokes: [
      'M 20 60 L 30 17 L 54 46 L 82 15 L 78 60',
      'M 100 18 Q 116 15 130 17 M 115 17 L 107 60 M 94 60 Q 108 58 122 59',
      'M 144 17 L 188 60 M 192 16 L 140 61',
    ],
    underline: 'M 22 74 Q 108 62 198 72',
    underlineSub: 'M 72 82 Q 130 76 178 80',
    drips: [
      { x: 78, y1: 58, y2: 74 },
      { x: 188, y1: 58, y2: 71 },
    ],
  },
  FIT: {
    strokes: [
      'M 34 60 L 42 17 Q 64 14 82 16 M 38 38 Q 56 35 72 37',
      'M 96 18 Q 112 15 126 17 M 111 17 L 103 60 M 90 60 Q 104 58 118 59',
      'M 136 18 Q 162 13 190 16 M 164 16 L 154 61',
    ],
    underline: 'M 30 74 Q 112 64 192 71',
    drips: [
      { x: 40, y1: 59, y2: 73 },
      { x: 154, y1: 60, y2: 76 },
    ],
  },
  RAW: {
    strokes: [
      'M 22 60 L 30 17 C 52 14, 68 20, 63 32 C 59 42, 42 43, 27 42 M 44 42 L 66 61',
      'M 82 61 L 106 16 L 122 60 M 88 45 Q 104 42 119 44',
      'M 136 17 L 145 60 L 166 30 L 181 60 L 200 16',
    ],
    underline: 'M 20 74 Q 110 64 202 71',
    drips: [
      { x: 66, y1: 60, y2: 73 },
      { x: 181, y1: 59, y2: 75 },
    ],
  },
}

/** 霓虹玻璃灯管手写涂鸦标签（宽外漫射光晕 + 饱和灯管体 + 炽白灯丝内芯 + 对比色霓虹下划线与滴墨） */
export function GraffitiTagWord({
  word,
  primary = 'lime',
  secondary = 'pink',
  className = '',
}: {
  word: GraffitiWord
  primary?: NeonTone
  secondary?: NeonTone
  className?: string
}) {
  const def = TAG_PATHS[word]
  const main = NEON_MAP[primary]
  const sub = NEON_MAP[secondary]

  return (
    <svg viewBox="0 0 220 94" fill="none" aria-hidden="true" focusable="false" className={className}>
      {/* Layer 1: 宽外漫射光晕 */}
      <g stroke={main.halo} strokeWidth="14" strokeLinecap="round" strokeLinejoin="round" opacity={0.55}>
        {def.strokes.map((d, idx) => (
          <path key={`h-${idx}`} d={d} />
        ))}
      </g>
      <path d={def.underline} stroke={sub.halo} strokeWidth="10" strokeLinecap="round" opacity={0.6} />

      {/* Layer 2: 霓虹灯管饱和主体（平滑描边光流，无闪烁） */}
      <g stroke={main.tube} strokeWidth="4.8" strokeLinecap="round" strokeLinejoin="round">
        {def.strokes.map((d, idx) => (
          <path
            key={`t-${idx}`}
            d={d}
            pathLength={100}
            className="graffiti-draw"
            style={{ animationDelay: `${idx * 0.45}s` }}
          />
        ))}
      </g>
      <path
        d={def.underline}
        stroke={sub.tube}
        strokeWidth="3.6"
        strokeLinecap="round"
        pathLength={100}
        className="graffiti-draw"
      />
      {def.underlineSub && (
        <path d={def.underlineSub} stroke={main.tube} strokeWidth="2.2" strokeLinecap="round" opacity={0.78} />
      )}

      {/* Layer 3: 炽白玻璃灯丝内芯 */}
      <g
        stroke={main.core}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ opacity: 'var(--neon-core-opacity)' }}
      >
        {def.strokes.map((d, idx) => (
          <path
            key={`c-${idx}`}
            d={d}
            pathLength={100}
            className="graffiti-draw"
            style={{ animationDelay: `${idx * 0.45}s` }}
          />
        ))}
      </g>
      <path
        d={def.underline}
        stroke={sub.core}
        strokeWidth="1.2"
        strokeLinecap="round"
        pathLength={100}
        className="graffiti-draw"
        style={{ opacity: 'var(--neon-core-opacity)' }}
      />

      {/* 霓虹滴墨光珠 */}
      <g stroke={sub.tube} strokeLinecap="round" fill={sub.tube}>
        {def.drips.map((drip, idx) => (
          <g key={`d-${idx}`}>
            <line x1={drip.x} y1={drip.y1} x2={drip.x} y2={drip.y2} stroke={sub.halo} strokeWidth="6" opacity={0.55} />
            <line x1={drip.x} y1={drip.y1} x2={drip.x} y2={drip.y2} strokeWidth="2.4" />
            <circle cx={drip.x} cy={drip.y2 + 3.2} r="2.1" stroke="none" />
            <circle
              cx={drip.x}
              cy={drip.y2 + 3.2}
              r="0.9"
              fill={sub.core}
              stroke="none"
              style={{ opacity: 'var(--neon-core-opacity)' }}
            />
          </g>
        ))}
      </g>
    </svg>
  )
}

/** 匀速旋转霓虹潮牌圆形印章（赛博青灯环 + 酸绿中心四芒星灯芯） */
export function StreetSealStamp({
  ringTone = 'cyan',
  starTone = 'lime',
  className = '',
}: {
  ringTone?: NeonTone
  starTone?: NeonTone
  className?: string
}) {
  const uid = useId().replace(/:/g, '')
  const ringId = `seal-ring-${uid}`
  const ring = NEON_MAP[ringTone]
  const star = NEON_MAP[starTone]

  return (
    <svg viewBox="0 0 144 144" fill="none" aria-hidden="true" focusable="false" className={className}>
      <defs>
        <path id={ringId} d="M 72,72 m -49,0 a 49,49 0 1,1 98,0 a 49,49 0 1,1 -98,0" />
      </defs>

      {/* 外灯环漫射光晕 + 管身 */}
      <circle cx="72" cy="72" r="65" stroke={ring.halo} strokeWidth="6" strokeDasharray="6 5" opacity={0.45} />
      <circle cx="72" cy="72" r="65" stroke={ring.tube} strokeWidth="1.7" strokeDasharray="6 5" opacity={0.88} />
      <circle cx="72" cy="72" r="37" stroke={ring.halo} strokeWidth="4.5" opacity={0.4} />
      <circle cx="72" cy="72" r="37" stroke={ring.tube} strokeWidth="1.5" opacity={0.82} />

      <text
        fill={ring.tube}
        fontSize="10.2"
        fontWeight="800"
        letterSpacing="2.9"
        fontFamily="'JetBrains Mono', ui-monospace, monospace"
      >
        <textPath href={`#${ringId}`} startOffset="0%">
          OOTD STUDIO ✦ MIX &amp; MATCH ✦
        </textPath>
      </text>

      {/* 中心发光四芒星 + 准星 */}
      <path
        d="M 72 51 L 76.2 67.8 L 93 72 L 76.2 76.2 L 72 93 L 67.8 76.2 L 51 72 L 67.8 67.8 Z"
        fill={star.halo}
        stroke={star.tube}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M 72 56 L 74.8 69.2 L 88 72 L 74.8 74.8 L 72 88 L 69.2 74.8 L 56 72 L 69.2 69.2 Z"
        stroke={star.core}
        strokeWidth="1"
        strokeLinejoin="round"
        style={{ opacity: 'var(--neon-core-opacity)' }}
      />
      <line x1="72" y1="39" x2="72" y2="46" stroke={ring.tube} strokeWidth="1.5" />
      <line x1="72" y1="98" x2="72" y2="105" stroke={ring.tube} strokeWidth="1.5" />
      <line x1="39" y1="72" x2="46" y2="72" stroke={ring.tube} strokeWidth="1.5" />
      <line x1="98" y1="72" x2="105" y2="72" stroke={ring.tube} strokeWidth="1.5" />
    </svg>
  )
}

/** 霓虹玻璃管狂野箭标（电光紫主灯管 + 赛博青速度飞线） */
export function WildstyleArrow({
  primary = 'violet',
  secondary = 'cyan',
  className = '',
}: {
  primary?: NeonTone
  secondary?: NeonTone
  className?: string
}) {
  const main = NEON_MAP[primary]
  const sub = NEON_MAP[secondary]
  const shaft = 'M 12 74 C 38 76, 52 28, 96 30 C 114 31, 128 24, 138 15'
  const head = 'M 111 13 L 140 13 L 131 39'
  const trail = 'M 24 82 C 49 82, 62 42, 98 41'

  return (
    <svg viewBox="0 0 156 92" fill="none" aria-hidden="true" focusable="false" className={className}>
      {/* 外光晕 */}
      <g stroke={main.halo} strokeWidth="13" strokeLinecap="round" strokeLinejoin="round" opacity={0.55}>
        <path d={shaft} />
        <path d={head} />
      </g>
      <path d={trail} stroke={sub.halo} strokeWidth="7" strokeLinecap="round" strokeDasharray="10 6" opacity={0.5} />

      {/* 灯管主体 */}
      <path
        d={shaft}
        stroke={main.tube}
        strokeWidth="4.4"
        strokeLinecap="round"
        pathLength={100}
        className="graffiti-draw"
      />
      <path d={head} stroke={main.tube} strokeWidth="4.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d={trail} stroke={sub.tube} strokeWidth="2.4" strokeLinecap="round" strokeDasharray="10 6" />

      {/* 炽白灯丝内芯 */}
      <g
        stroke={main.core}
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ opacity: 'var(--neon-core-opacity)' }}
      >
        <path d={shaft} pathLength={100} className="graffiti-draw" />
        <path d={head} />
      </g>

      {/* 光珠 */}
      <circle cx="145" cy="9" r="4.8" fill={sub.halo} />
      <circle cx="145" cy="9" r="2.6" fill={sub.tube} />
      <circle cx="145" cy="9" r="1.1" fill={sub.core} style={{ opacity: 'var(--neon-core-opacity)' }} />
      <circle cx="9" cy="64" r="2.4" fill={main.tube} />
    </svg>
  )
}

/** 霓虹粉红玻璃管三尖皇冠 */
export function StreetCrown({
  tone = 'pink',
  className = '',
}: {
  tone?: NeonTone
  className?: string
}) {
  const c = NEON_MAP[tone]
  const body = 'M 16 50 L 9 20 L 32 35 L 46 11 L 60 35 L 83 20 L 76 50 Z'
  const base = 'M 18 58 Q 46 53 74 58'

  return (
    <svg viewBox="0 0 92 68" fill="none" aria-hidden="true" focusable="false" className={className}>
      {/* 外光晕 */}
      <path d={body} stroke={c.halo} strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" opacity={0.55} />
      <path d={base} stroke={c.halo} strokeWidth="8.5" strokeLinecap="round" opacity={0.55} />

      {/* 灯管体 */}
      <path d={body} stroke={c.tube} strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <path d={base} stroke={c.tube} strokeWidth="3.2" strokeLinecap="round" />

      {/* 亮白灯丝内芯 */}
      <path
        d={body}
        stroke={c.core}
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ opacity: 'var(--neon-core-opacity)' }}
      />
      <path
        d={base}
        stroke={c.core}
        strokeWidth="1.1"
        strokeLinecap="round"
        style={{ opacity: 'var(--neon-core-opacity)' }}
      />

      {/* 三尖赛博霓虹光点 */}
      <circle cx="9" cy="11" r="3" fill="var(--neon-cyan)" />
      <circle cx="46" cy="4.5" r="3.4" fill="var(--neon-lime)" />
      <circle cx="83" cy="11" r="3" fill="var(--neon-violet)" />
    </svg>
  )
}

/** 赛博青霓虹闪电折线灯管 */
export function GraffitiZigzag({
  tone = 'cyan',
  className = '',
}: {
  tone?: NeonTone
  className?: string
}) {
  const c = NEON_MAP[tone]
  const zig = 'M 8 33 L 29 12 L 45 31 L 67 10 L 84 30 L 114 13'

  return (
    <svg viewBox="0 0 124 46" fill="none" aria-hidden="true" focusable="false" className={className}>
      <path d={zig} stroke={c.halo} strokeWidth="12" strokeLinecap="round" strokeLinejoin="round" opacity={0.55} />
      <path
        d={zig}
        stroke={c.tube}
        strokeWidth="4"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={100}
        className="graffiti-draw-fast"
      />
      <path
        d={zig}
        stroke={c.core}
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        pathLength={100}
        className="graffiti-draw-fast"
        style={{ opacity: 'var(--neon-core-opacity)' }}
      />
    </svg>
  )
}

const HALFTONE_DOTS = Array.from({ length: 5 }, (_, row) =>
  Array.from({ length: 6 }, (_, col) => {
    const dist = row * 0.72 + col * 0.52
    const r = Math.max(0.85, 3.1 - dist * 0.42)
    return {
      key: `${row}-${col}`,
      cx: 8 + col * 14 + (row % 2) * 5,
      cy: 8 + row * 14,
      r: Number(r.toFixed(2)),
      opacity: Number(Math.max(0.24, 0.92 - dist * 0.11).toFixed(2)),
    }
  }),
).flat()

/** 霓虹反光半调点阵 */
export function HalftoneCluster({
  tone = 'cyan',
  className = '',
}: {
  tone?: NeonTone | 'ink'
  className?: string
}) {
  const fill = tone === 'ink' ? 'var(--graffiti-ink)' : NEON_MAP[tone].tube
  return (
    <svg viewBox="0 0 96 74" fill="none" aria-hidden="true" focusable="false" className={className}>
      {HALFTONE_DOTS.map((d) => (
        <circle key={d.key} cx={d.cx} cy={d.cy} r={d.r} fill={fill} opacity={d.opacity} />
      ))}
    </svg>
  )
}

/** 霓虹发光四芒星 ✦ */
export function StreetStar({
  tone = 'cyan',
  className = '',
}: {
  tone?: NeonTone
  className?: string
}) {
  const c = NEON_MAP[tone]
  const starPath = 'M 22 3 L 26.8 17.2 L 41 22 L 26.8 26.8 L 22 41 L 17.2 26.8 L 3 22 L 17.2 17.2 Z'
  return (
    <svg viewBox="0 0 44 44" fill="none" aria-hidden="true" focusable="false" className={className}>
      <path d={starPath} stroke={c.halo} strokeWidth="7" strokeLinejoin="round" opacity={0.55} />
      <path d={starPath} fill={c.halo} stroke={c.tube} strokeWidth="2.4" strokeLinejoin="round" />
      <path
        d={starPath}
        stroke={c.core}
        strokeWidth="0.95"
        strokeLinejoin="round"
        style={{ opacity: 'var(--neon-core-opacity)' }}
      />
    </svg>
  )
}

/** 霓虹叉号灯管 ✕ */
export function SprayCross({
  tone = 'pink',
  className = '',
}: {
  tone?: NeonTone
  className?: string
}) {
  const c = NEON_MAP[tone]
  return (
    <svg viewBox="0 0 36 36" fill="none" aria-hidden="true" focusable="false" className={className}>
      <g stroke={c.halo} strokeWidth="9" strokeLinecap="round" opacity={0.55}>
        <path d="M 7 8 L 29 28" />
        <path d="M 28 7 L 8 29" />
      </g>
      <g stroke={c.tube} strokeWidth="3.8" strokeLinecap="round">
        <path d="M 7 8 L 29 28" />
        <path d="M 28 7 L 8 29" />
      </g>
      <g stroke={c.core} strokeWidth="1.2" strokeLinecap="round" style={{ opacity: 'var(--neon-core-opacity)' }}>
        <path d="M 7 8 L 29 28" />
        <path d="M 28 7 L 8 29" />
      </g>
      <circle cx="31" cy="14" r="1.8" fill={c.tube} />
      <circle cx="5" cy="21" r="1.6" fill={c.tube} />
    </svg>
  )
}

/** 霓虹街头警示斜纹条 //// */
export function HazardTicks({
  tone = 'pink',
  className = '',
}: {
  tone?: NeonTone
  className?: string
}) {
  const c = NEON_MAP[tone]
  return (
    <svg viewBox="0 0 88 22" fill="none" aria-hidden="true" focusable="false" className={className}>
      {[0, 16, 32, 48, 64].map((x) => (
        <g key={x}>
          <path d={`M ${x + 12} 3 L ${x + 3} 19`} stroke={c.halo} strokeWidth="8" strokeLinecap="round" opacity={0.45} />
          <path d={`M ${x + 12} 3 L ${x + 3} 19`} stroke={c.tube} strokeWidth="3.4" strokeLinecap="round" />
        </g>
      ))}
    </svg>
  )
}
