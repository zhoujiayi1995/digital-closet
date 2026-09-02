import { format } from 'date-fns'
import { zhCN } from 'date-fns/locale'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { itemsApi, wearApi, weatherApi } from '../../api'
import { useMe } from '../../hooks/useMe'
import { ItemThumb } from '../../components/ui/primitives'

export default function HomePage() {
  const { data: me } = useMe()
  const navigate = useNavigate()
  const weather = useQuery({ queryKey: ['weather'], queryFn: weatherApi.current, retry: false })
  const suggestions = useQuery({ queryKey: ['wear-suggestions'], queryFn: wearApi.suggestions })
  const advice = weather.data?.advice
  const warmth = advice?.warmth_range
  const suitable = useQuery({
    queryKey: ['suitable', warmth],
    queryFn: () =>
      itemsApi.list({
        warmth_min: warmth?.min,
        warmth_max: warmth?.max,
        status: 'active',
        limit: 12,
      }),
    enabled: Boolean(warmth),
  })

  const hour = new Date().getHours()
  const greet = hour < 11 ? '早安' : hour < 18 ? '午安' : '晚安'
  const w = weather.data

  return (
    <div className="px-5 pt-10 max-w-[1280px] mx-auto lg:px-12">
      <div className="label">{format(new Date(), 'MM.dd EEE', { locale: zhCN }).toUpperCase()}</div>
      <h1 className="serif-display text-[40px] leading-[48px] mt-2 mb-12">
        {greet}，{me?.profile?.nickname || ''}
      </h1>

      <section className="mb-12">
        <div className="label">WEATHER</div>
        {weather.isError || (!w && !weather.isLoading) ? (
          <div className="mt-4">
            <p className="text-fg-secondary mb-3">设置城市以查看天气</p>
            <button className="btn-text" onClick={() => navigate('/me')}>
              设置常驻城市 →
            </button>
          </div>
        ) : w ? (
          <div className="mt-3">
            <div className="text-fg-secondary">
              {w.location?.name} · {w.current?.weather_text}
              {w.is_stale ? ` · 数据更新于 ${Math.round((w.cache_age_seconds || 0) / 60)} 分钟前` : ''}
            </div>
            <div className="flex items-end justify-between mt-4">
              <div className="tabular text-[40px] leading-[44px] font-light">
                {Math.round(w.today?.apparent_temp_min)}° — {Math.round(w.today?.apparent_temp_max)}°
              </div>
              <div className="label">{w.today?.temperature_band_text}</div>
            </div>
            <h3 className="text-[17px] mt-6">{w.advice?.headline}</h3>
            <p className="text-fg-secondary text-[13px] mt-1">{w.advice?.notes?.[0]}</p>
            <ul className="mt-4 space-y-1 text-[13px] text-fg-secondary">
              {(w.advice?.notes || []).slice(1).map((n: string) => (
                <li key={n}>· {n}</li>
              ))}
            </ul>
            <p className="text-[11px] text-fg-tertiary mt-6">天气数据由 Open-Meteo 提供（CC BY 4.0）</p>
          </div>
        ) : (
          <div className="h-24 bg-sunken mt-4" />
        )}
      </section>

      <div className="hairline mb-12" />

      <section className="mb-12">
        <div className="label">SUITABLE TODAY</div>
        <h2 className="serif-display text-[22px] mt-1 mb-5">适合今天</h2>
        <div className="flex gap-3 overflow-x-auto pb-2">
          {(suitable.data?.items || []).map((item: { id: string; name: string; image_urls?: { thumb?: string } }) => (
            <button key={item.id} className="w-24 shrink-0 text-left" onClick={() => navigate(`/items/${item.id}`)}>
              <ItemThumb src={item.image_urls?.thumb} alt={item.name} className="aspect-[3/4]" />
              <div className="text-[12px] mt-2 truncate">{item.name}</div>
            </button>
          ))}
          {!suitable.data?.items?.length && <p className="text-fg-tertiary text-[13px]">录入衣物后，这里会筛出适合今日温度的单品</p>}
        </div>
      </section>

      <div className="hairline mb-12" />

      <section className="mb-12">
        <h2 className="serif-display text-[22px] mb-4">今天穿了什么？</h2>
        {suggestions.data?.planned_today ? (
          <div className="flex items-center justify-between py-4 hairline">
            <span>{suggestions.data.planned_today.outfit_name}</span>
            <button
              className="btn-text"
              onClick={() => wearApi.confirm(suggestions.data.planned_today.id).then(() => suggestions.refetch())}
            >
              确认已穿
            </button>
          </div>
        ) : null}
        {(suggestions.data?.frequent_outfits || []).map((o: { id: string; name: string }) => (
          <div key={o.id} className="flex items-center justify-between py-4 hairline">
            <span>{o.name}</span>
            <button
              className="btn-text"
              onClick={() =>
                wearApi
                  .create({ worn_date: format(new Date(), 'yyyy-MM-dd'), log_type: 'actual', outfit_id: o.id })
                  .then(() => suggestions.refetch())
              }
            >
              记录
            </button>
          </div>
        ))}
        <button className="btn-text mt-4" onClick={() => navigate('/calendar')}>
          记录今天穿了什么 →
        </button>
      </section>

      <div className="hairline mb-12" />
      <button className="serif-display text-[26px] mb-16" onClick={() => navigate('/styling')}>
        帮我搭配今天 →
      </button>
    </div>
  )
}
