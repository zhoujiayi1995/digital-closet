import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { authApi, meApi, weatherApi } from '../../api'
import { useMe } from '../../hooks/useMe'
import { useThemeStore } from '../../stores/themeStore'
import { SectionHead } from '../../components/ui/primitives'

export default function MePage() {
  const { data: me, refetch } = useMe()
  const navigate = useNavigate()
  const theme = useThemeStore()
  const [q, setQ] = useState('')
  const [results, setResults] = useState<{ name: string; latitude: number; longitude: number; timezone?: string; admin1?: string }[]>([])

  async function search() {
    if (!q) return
    const res = await weatherApi.geocode(q)
    setResults(res.results || [])
  }

  return (
    <div className="px-5 pt-10 max-w-xl mx-auto lg:px-12 pb-16">
      <SectionHead en="PROFILE" zh={me?.profile?.nickname || '我的'} />
      <p className="text-fg-secondary mb-10">{me?.email}</p>
      <section className="mb-12">
        <div className="label mb-4">01 ── 外观</div>
        <div className="flex gap-3">
          {(['system', 'light', 'dark'] as const).map((m) => (
            <button key={m} className={`chip ${theme.mode === m ? 'chip-on' : ''}`} onClick={() => {
              theme.setMode(m)
              meApi.patchSettings({ theme_mode: m })
            }}>
              {m === 'system' ? '跟随系统' : m === 'light' ? '浅色' : '深色'}
            </button>
          ))}
        </div>
      </section>
      <section className="mb-12">
        <div className="label mb-4">02 ── 城市</div>
        <p className="mb-3">{me?.profile?.city_name || '尚未设置'}</p>
        <input className="input" placeholder="搜索城市" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn-text mt-3" onClick={search}>搜索</button>
        {results.map((r) => (
          <button
            key={`${r.latitude}-${r.longitude}`}
            className="block py-3 hairline w-full text-left"
            onClick={async () => {
              await meApi.patchProfile({
                city_name: r.name,
                latitude: r.latitude,
                longitude: r.longitude,
                timezone: r.timezone,
                onboarding_completed: true,
              })
              refetch()
              setResults([])
            }}
          >
            {r.name} {r.admin1}
          </button>
        ))}
        <p className="text-[11px] text-fg-tertiary mt-6">天气数据由 Open-Meteo 提供（CC BY 4.0）</p>
      </section>
      <button className="btn-text mb-8" onClick={() => navigate('/stats')}>查看统计 →</button>
      <div>
        <button
          className="text-accent-alt"
          onClick={async () => {
            await authApi.logout()
            navigate('/login')
          }}
        >
          登出
        </button>
      </div>
    </div>
  )
}
