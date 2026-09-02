import { useQuery } from '@tanstack/react-query'
import { Bar, BarChart, ResponsiveContainer, XAxis, YAxis } from 'recharts'
import { statsApi } from '../../api'
import { SectionHead } from '../../components/ui/primitives'

export default function StatsPage() {
  const overview = useQuery({ queryKey: ['stats'], queryFn: statsApi.overview })
  const dist = useQuery({ queryKey: ['dist', 'category'], queryFn: () => statsApi.distribution('category') })
  const never = useQuery({ queryKey: ['never'], queryFn: () => statsApi.items('never_worn') })
  const o = overview.data

  return (
    <div className="px-5 pt-10 max-w-[1280px] mx-auto lg:px-12 pb-16">
      <SectionHead en="STATISTICS" zh="统计" />
      <section className="mb-12">
        <div className="label">01 ── 衣柜利用率</div>
        <div className="tabular text-[40px] font-light mt-4">
          {o ? Math.round((o.utilization.rate_90d || 0) * 100) : '—'}%
        </div>
        <p className="text-fg-secondary text-[13px] mt-2">
          近 90 天穿过 {o?.utilization.worn_items_90d || 0} / {o?.wardrobe.active_items || 0} 件
        </p>
      </section>
      <div className="hairline mb-12" />
      <section className="mb-12">
        <div className="label">02 ── 品类构成</div>
        <div className="h-56 mt-6">
          <ResponsiveContainer>
            <BarChart data={dist.data?.buckets || []} layout="vertical" margin={{ left: 40 }}>
              <XAxis type="number" hide />
              <YAxis type="category" dataKey="label" width={48} tick={{ fill: 'var(--fg-secondary)', fontSize: 12 }} />
              <Bar dataKey="count" fill="var(--fg-primary)" barSize={8} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <div className="hairline mb-12" />
      <section>
        <div className="label">03 ── 从未穿过</div>
        <p className="tabular text-[22px] mt-3 mb-4">{o?.utilization.never_worn_count || 0} 件</p>
        {(never.data?.items || []).map((i: { id: string; name: string }) => (
          <div key={i.id} className="py-3 hairline">{i.name}</div>
        ))}
      </section>
      <div className="hairline my-12" />
      <p className="text-fg-secondary text-[13px]">
        衣柜总价值 ¥{o?.wardrobe.total_value || '0'}
        {o?.wardrobe.items_without_price ? ` · ${o.wardrobe.items_without_price} 件未填价格` : ''}
      </p>
    </div>
  )
}
