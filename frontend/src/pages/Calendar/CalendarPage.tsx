import { addMonths, eachDayOfInterval, endOfMonth, format, startOfMonth, startOfWeek, endOfWeek } from 'date-fns'
import { zhCN } from 'date-fns/locale'
import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { calendarApi, outfitsApi, wearApi } from '../../api'
import { SectionHead } from '../../components/ui/primitives'

export default function CalendarPage() {
  const [cursor, setCursor] = useState(new Date())
  const start = startOfWeek(startOfMonth(cursor), { weekStartsOn: 1 })
  const end = endOfWeek(endOfMonth(cursor), { weekStartsOn: 1 })
  const q = useQuery({
    queryKey: ['calendar', format(start, 'yyyy-MM-dd'), format(end, 'yyyy-MM-dd')],
    queryFn: () => calendarApi.month(format(start, 'yyyy-MM-dd'), format(end, 'yyyy-MM-dd')),
  })
  const outfits = useQuery({ queryKey: ['outfits'], queryFn: () => outfitsApi.list() })
  const [picked, setPicked] = useState<string | null>(null)
  const days = eachDayOfInterval({ start, end })
  const map = Object.fromEntries((q.data?.days || []).map((d: { date: string }) => [d.date, d]))

  return (
    <div className="px-5 pt-10 max-w-[1280px] mx-auto lg:px-12 pb-16">
      <SectionHead
        en="CALENDAR"
        zh="日历"
        extra={
          <div className="flex gap-4">
            <button onClick={() => setCursor(addMonths(cursor, -1))}>‹</button>
            <span className="tabular">{format(cursor, 'yyyy 年 M 月', { locale: zhCN })}</span>
            <button onClick={() => setCursor(addMonths(cursor, 1))}>›</button>
          </div>
        }
      />
      <div className="grid grid-cols-7 text-center label mb-3">
        {['一', '二', '三', '四', '五', '六', '日'].map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-px bg-line">
        {days.map((d) => {
          const key = format(d, 'yyyy-MM-dd')
          const info = map[key]
          const isToday = key === format(new Date(), 'yyyy-MM-dd')
          return (
            <button
              key={key}
              className="bg-base min-h-[88px] p-1 text-left"
              onClick={() => setPicked(key)}
            >
              <div className={`text-[13px] ${isToday ? 'underline decoration-accent' : ''}`}>{d.getDate()}</div>
              {info?.weather && (
                <div className="text-[10px] text-fg-tertiary tabular">
                  {Math.round(info.weather.apparent_temp_min)}-{Math.round(info.weather.apparent_temp_max)}°
                </div>
              )}
              <div className="flex gap-0.5 mt-1">
                {(info?.logs || []).slice(0, 2).map((log: { id: string; cover_url?: string }) => (
                  <div key={log.id} className="w-5 h-6 bg-image border border-line overflow-hidden">
                    {log.cover_url && <img src={log.cover_url} alt="" className="w-full h-full object-cover" />}
                  </div>
                ))}
              </div>
            </button>
          )
        })}
      </div>
      {picked && (
        <div className="mt-10">
          <h3 className="serif-display text-[22px] mb-4">{picked}</h3>
          {(map[picked]?.logs || []).map((log: { id: string; outfit_name?: string; log_type: string }) => (
            <div key={log.id} className="py-3 hairline flex justify-between">
              <span>{log.outfit_name || '临时组合'} · {log.log_type === 'planned' ? '计划' : '已穿'}</span>
            </div>
          ))}
          <p className="text-[13px] text-fg-secondary mt-4 mb-3">选择一套搭配记入这天</p>
          {(outfits.data?.items || []).slice(0, 8).map((o: { id: string; name: string }) => (
            <button
              key={o.id}
              className="block py-3 hairline w-full text-left"
              onClick={() =>
                wearApi
                  .create({
                    worn_date: picked,
                    log_type: picked >= format(new Date(), 'yyyy-MM-dd') && picked !== format(new Date(), 'yyyy-MM-dd') ? 'planned' : 'actual',
                    outfit_id: o.id,
                  })
                  .then(() => q.refetch())
              }
            >
              {o.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
