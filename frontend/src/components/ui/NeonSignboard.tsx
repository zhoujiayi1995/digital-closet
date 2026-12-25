import { useEffect, useId, useState } from 'react'
import '@fontsource/pacifico/latin-400.css'

/** 港式复古霓虹气态灯管四色循环渐变（胭脂红 → 琥珀暖金 → 港风孔雀青 → 雾绛紫） */
function VintageHkNeonGradient({ id, animate }: { id: string; animate: boolean }) {
  return (
    <linearGradient
      id={id}
      gradientUnits="userSpaceOnUse"
      x1="0"
      y1="0"
      x2="380"
      y2="0"
      spreadMethod="repeat"
    >
      <stop offset="0%" stopColor="#f24c7c" />
      <stop offset="25%" stopColor="#f5a64b" />
      <stop offset="50%" stopColor="#45d0c8" />
      <stop offset="75%" stopColor="#b374e8" />
      <stop offset="100%" stopColor="#f24c7c" />
      {animate && (
        <animateTransform
          attributeName="gradientTransform"
          type="translate"
          from="0 0"
          to="380 0"
          dur="6.8s"
          repeatCount="indefinite"
        />
      )}
    </linearGradient>
  )
}

export function NeonSignboard({
  brand,
  title,
  className = '',
}: {
  brand: string
  title: string
  className?: string
}) {
  const uid = useId().replace(/:/g, '')
  const [paused, setPaused] = useState(
    () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  )
  const [reducedMotion, setReducedMotion] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )

  useEffect(() => {
    const onVisibility = () => setPaused(document.visibilityState === 'hidden')
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (e: MediaQueryListEvent) => setReducedMotion(e.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  const animate = !paused && !reducedMotion
  const auraGradId = `hk-aura-grad-${uid}`
  const tubeGradId = `hk-tube-grad-${uid}`

  return (
    <header className={`neon-marquee ${className}`}>
      {/* 顶层：悬空双轨中空连笔霓虹字（直接渐变描边，无 mask/rect，彻底零横线伪影） */}
      <div className="neon-marquee-script-wrap" role="img" aria-label={brand}>
        {/* 外层宽幅复古雾光漫射 */}
        <svg
          viewBox="0 0 380 82"
          fill="none"
          aria-hidden="true"
          focusable="false"
          className="neon-marquee-svg neon-marquee-aura"
        >
          <defs>
            <VintageHkNeonGradient id={auraGradId} animate={animate} />
          </defs>
          <text
            x="190"
            y="60"
            textAnchor="middle"
            transform="rotate(-1.8 190 50)"
            className="neon-marquee-text"
            fill="none"
            stroke={`url(#${auraGradId})`}
            strokeWidth="6"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {brand}
          </text>
        </svg>

        {/* 主双轨中空玻璃管 + 暖白灯丝内芯 */}
        <svg
          viewBox="0 0 380 82"
          fill="none"
          aria-hidden="true"
          focusable="false"
          className="neon-marquee-svg neon-marquee-tubes"
        >
          <defs>
            <VintageHkNeonGradient id={tubeGradId} animate={animate} />
          </defs>

          {/* 浅色模式专属：深墨色贴管管壳投影（暗黑模式透明度为 0） */}
          <text
            x="190"
            y="60"
            dy="1.6"
            textAnchor="middle"
            transform="rotate(-1.8 190 50)"
            className="neon-marquee-text neon-marquee-casing"
            fill="none"
            stroke="#141724"
            strokeWidth="5.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {brand}
          </text>

          {/* 贴管柔雾漫射层 */}
          <text
            x="190"
            y="60"
            textAnchor="middle"
            transform="rotate(-1.8 190 50)"
            className="neon-marquee-text"
            fill="none"
            stroke={`url(#${tubeGradId})`}
            strokeWidth="5"
            opacity={0.28}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {brand}
          </text>

          {/* 双轨中空彩色玻璃管壁 */}
          <text
            x="190"
            y="60"
            textAnchor="middle"
            transform="rotate(-1.8 190 50)"
            className="neon-marquee-text"
            fill="none"
            stroke={`url(#${tubeGradId})`}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {brand}
          </text>

          {/* 暖白复古灯丝管芯 */}
          <text
            x="190"
            y="60"
            textAnchor="middle"
            transform="rotate(-1.8 190 50)"
            className="neon-marquee-text"
            fill="none"
            stroke="rgba(255, 246, 236, 0.86)"
            strokeWidth="0.9"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {brand}
          </text>
        </svg>
      </div>

      {/* 下层：微斜复古暖白发光主标题 */}
      <h1 className="neon-marquee-title">{title}</h1>
    </header>
  )
}
