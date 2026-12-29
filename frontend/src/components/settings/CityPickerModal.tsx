import { useState } from 'react'
import { motion } from 'framer-motion'
import { X } from 'lucide-react'
import { meApi, weatherApi } from '../../api'
import { extractApiError } from '../../lib/apiError'
import { type CityLocationPayload } from '../../lib/city'
import { BottomSheet, type SheetDragProps } from '../ui/BottomSheet'

type GeoResult = {
  name: string
  latitude: number
  longitude: number
  timezone?: string
  admin1?: string
}

const POPULAR: GeoResult[] = [
  { name: '北京', latitude: 39.9042, longitude: 116.4074, timezone: 'Asia/Shanghai' },
  { name: '上海', latitude: 31.2304, longitude: 121.4737, timezone: 'Asia/Shanghai' },
  { name: '广州', latitude: 23.1291, longitude: 113.2644, timezone: 'Asia/Shanghai' },
  { name: '深圳', latitude: 22.5431, longitude: 114.0579, timezone: 'Asia/Shanghai' },
  { name: '杭州', latitude: 30.2741, longitude: 120.1551, timezone: 'Asia/Shanghai' },
  { name: '成都', latitude: 30.5728, longitude: 104.0668, timezone: 'Asia/Shanghai' },
  { name: '南京', latitude: 32.0603, longitude: 118.7969, timezone: 'Asia/Shanghai' },
  { name: '武汉', latitude: 30.5928, longitude: 114.3055, timezone: 'Asia/Shanghai' },
  { name: '西安', latitude: 34.3416, longitude: 108.9398, timezone: 'Asia/Shanghai' },
  { name: '重庆', latitude: 29.563, longitude: 106.5516, timezone: 'Asia/Shanghai' },
]

export function CityPickerModal({
  open,
  currentName,
  onClose,
  onSaved,
}: {
  open: boolean
  currentName?: string | null
  onClose: () => void
  onSaved: (location: CityLocationPayload) => void
}) {
  return (
    <BottomSheet open={open} onClose={onClose} ariaLabelledBy="city-picker-title" sizing="auto" zClassName="z-50">
      {({ drag }) => (
        <CityPickerContent
          currentName={currentName}
          onClose={onClose}
          onSaved={onSaved}
          drag={drag}
        />
      )}
    </BottomSheet>
  )
}

function CityPickerContent({
  currentName,
  onClose,
  onSaved,
  drag,
}: {
  currentName?: string | null
  onClose: () => void
  onSaved: (location: CityLocationPayload) => void
  drag: SheetDragProps
}) {
  const [q, setQ] = useState('')
  const [results, setResults] = useState<GeoResult[]>([])
  const [searched, setSearched] = useState(false)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function search() {
    const query = q.trim()
    if (!query || loading) return
    setLoading(true)
    setSearched(true)
    setError('')
    try {
      const res = await weatherApi.geocode(query)
      setResults(res.results || [])
    } catch (err) {
      setResults([])
      setError(extractApiError(err, '搜索城市失败，请稍后重试'))
    } finally {
      setLoading(false)
    }
  }

  async function pick(city: GeoResult) {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      const location: CityLocationPayload = {
        city_name: city.name,
        latitude: city.latitude,
        longitude: city.longitude,
        timezone: city.timezone ?? null,
      }
      await meApi.patchProfile(location)
      onSaved(location)
      onClose()
    } catch (err) {
      setError(extractApiError(err, '保存常驻城市失败，请重试'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="flex-auto min-h-0 flex flex-col">
      <motion.header
        {...drag}
        className="px-4 pb-3 border-b-2 border-line-hard bg-elevated flex items-center justify-between gap-2 shrink-0 touch-none select-none"
      >
        <div className="min-w-0">
          <div className="label">LOCATION</div>
          <h2 id="city-picker-title" className="display-title text-h2 leading-tight mt-0.5">
            选择常驻城市
          </h2>
        </div>
        <button
          type="button"
          className="btn-icon min-w-[36px] min-h-[36px] shrink-0"
          aria-label="关闭"
          onClick={onClose}
        >
          <X size={17} strokeWidth={2.2} />
        </button>
      </motion.header>

      <div className="flex-auto min-h-0 overflow-y-auto overscroll-contain px-4 py-4 pb-[max(24px,env(safe-area-inset-bottom))]">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            void search()
          }}
        >
          <input
            className="input flex-1 min-w-0 py-2.5 text-body-sm"
            placeholder="输入城市名（如 苏州、东京）"
            aria-label="搜索城市"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <button className="btn-primary min-h-[42px] px-4 text-body-sm shrink-0" type="submit" disabled={loading}>
            {loading ? '搜索中' : '搜索'}
          </button>
        </form>

        {error && (
          <p role="alert" className="text-danger text-caption mt-3">
            {error}
          </p>
        )}

        {searched && !loading && !error && results.length === 0 && (
          <p className="text-fg-secondary text-caption mt-4">未找到该城市，试试更大的行政区名</p>
        )}

        {results.length > 0 && (
          <div className="mt-4 space-y-1.5">
            {results.map((r) => (
              <button
                key={`${r.latitude}-${r.longitude}`}
                type="button"
                className="w-full px-3 py-2.5 rounded-xl bg-sunken border border-line text-left text-body-sm font-bold hover:border-accent-fg"
                disabled={saving}
                onClick={() => void pick(r)}
              >
                {r.name} <span className="text-fg-tertiary font-normal text-caption ml-1">{r.admin1}</span>
              </button>
            ))}
          </div>
        )}

        <div className="label mt-6 mb-3">热门城市</div>
        <div className="flex flex-wrap gap-2">
          {POPULAR.map((city) => (
            <button
              key={city.name}
              type="button"
              aria-pressed={currentName === city.name}
              className={`chip ${currentName === city.name ? 'chip-on' : ''}`}
              disabled={saving}
              onClick={() => void pick(city)}
            >
              {city.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
