import { format } from 'date-fns'
import { zhCN } from 'date-fns/locale'
import { useMemo, useRef, useState } from 'react'
import { Info } from 'lucide-react'
import { wearApi } from '../../api'
import { useClosetDay } from '../../hooks/useClosetDay'
import { usePickerItems } from '../../hooks/usePickerItems'
import { useSuitableItemIds, type WeatherSuitableFilter } from '../../hooks/useSuitableItemIds'
import { extractApiError } from '../../lib/apiError'
import { hasWearItemSetChanged, resolveWearEditorTitle } from '../../lib/wearPicker'
import { BottomSheet, type SheetDragProps } from '../ui/BottomSheet'
import { ItemPickerSheetFrame, WearItemPicker, type WearPickItem } from './WearItemPicker'

export interface WearLogEditorDraft {
  mode: 'edit' | 'customize'
  wornDate: string
  logType: 'actual' | 'planned'
  logId?: string
  outfitName?: string | null
  occasions?: string[]
  initialItems: WearPickItem[]
}

export function WearLogEditorSheet({
  draft,
  weatherFilter,
  onClose,
  onSaved,
}: {
  draft: WearLogEditorDraft | null
  weatherFilter?: WeatherSuitableFilter | null
  onClose: () => void
  onSaved: (message: string) => Promise<void> | void
}) {
  const open = Boolean(draft)
  const contentKey = draft
    ? `${draft.mode}:${draft.logId || draft.wornDate}:${draft.initialItems.map((i) => i.id).join(',')}`
    : 'closed'

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      sizing="snap"
      initialSnap="full"
      desktopMaxWidthClass="md:max-w-[680px]"
      ariaLabelledBy="wear-editor-sheet-title"
      zClassName="z-50"
    >
      {({ drag }) =>
        draft ? (
          <WearLogEditorContent
            key={contentKey}
            draft={draft}
            weatherFilter={weatherFilter}
            drag={drag}
            onClose={onClose}
            onSaved={onSaved}
          />
        ) : null
      }
    </BottomSheet>
  )
}

function dedupeItems(list: WearPickItem[]): WearPickItem[] {
  const seen = new Set<string>()
  const out: WearPickItem[] = []
  for (const item of list) {
    if (!item.id || seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
  }
  return out
}

function WearLogEditorContent({
  draft,
  weatherFilter,
  drag,
  onClose,
  onSaved,
}: {
  draft: WearLogEditorDraft
  weatherFilter?: WeatherSuitableFilter | null
  drag: SheetDragProps
  onClose: () => void
  onSaved: (message: string) => Promise<void> | void
}) {
  const today = useClosetDay()
  const wardrobe = usePickerItems(true)
  const suitable = useSuitableItemIds(weatherFilter, true)

  const [picked, setPicked] = useState<WearPickItem[]>(() => dedupeItems(draft.initialItems))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const savingRef = useRef(false)

  const allItems = useMemo(() => (wardrobe.data?.items || []) as WearPickItem[], [wardrobe.data])
  const byId = useMemo(() => new Map(allItems.map((it) => [it.id, it])), [allItems])

  // 用衣橱完整元数据补齐已选条目（同时保留已收纳或已归档的历史单品）
  const resolvedPicked = useMemo(
    () =>
      picked.map((it) => {
        const full = byId.get(it.id)
        return full ? { ...it, ...full } : it
      }),
    [picked, byId],
  )

  const initialIds = useMemo(() => dedupeItems(draft.initialItems).map((it) => it.id), [draft.initialItems])
  const currentIds = useMemo(() => resolvedPicked.map((it) => it.id), [resolvedPicked])
  const changed = useMemo(() => hasWearItemSetChanged(initialIds, currentIds), [initialIds, currentIds])

  const isEdit = draft.mode === 'edit'
  const willDetachOutfit = isEdit && Boolean(draft.outfitName) && changed
  const canSubmit = resolvedPicked.length > 0 && !saving && (!isEdit || changed)

  const title = resolveWearEditorTitle({
    mode: draft.mode,
    wornDate: draft.wornDate,
    today,
    logType: draft.logType,
  })
  const dateLabel = useMemo(() => {
    try {
      return format(new Date(`${draft.wornDate}T12:00:00`), 'MM.dd EEE', { locale: zhCN })
    } catch {
      return draft.wornDate
    }
  }, [draft.wornDate])

  function toggle(item: WearPickItem) {
    if (saving) return
    setError('')
    setPicked((cur) => (cur.some((x) => x.id === item.id) ? cur.filter((x) => x.id !== item.id) : [...cur, item]))
  }

  async function submit() {
    if (!canSubmit || savingRef.current) return
    savingRef.current = true
    setSaving(true)
    setError('')
    try {
      if (isEdit) {
        if (!draft.logId) throw new Error('缺少记录标识')
        await wearApi.update(draft.logId, { item_ids: currentIds })
        const msg =
          draft.wornDate === today
            ? draft.logType === 'planned'
              ? `已更新今日计划（${currentIds.length} 件）`
              : `已更新今日 OOTD（${currentIds.length} 件）`
            : draft.logType === 'planned'
              ? `已更新计划穿搭（${currentIds.length} 件）`
              : `已更新穿搭记录（${currentIds.length} 件）`
        await onSaved(msg)
      } else {
        await wearApi.create({
          worn_date: draft.wornDate,
          log_type: draft.logType,
          item_ids: currentIds,
          occasions: draft.occasions,
        })
        const msg =
          draft.logType === 'planned'
            ? `已加入计划（${currentIds.length} 件）`
            : `已记入今日穿搭（${currentIds.length} 件）`
        await onSaved(msg)
      }
      onClose()
    } catch (err) {
      setError(extractApiError(err, isEdit ? '更新失败，请重试' : '记录失败，请重试'))
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const submitLabel = saving
    ? isEdit
      ? '保存中…'
      : '记录中…'
    : resolvedPicked.length === 0
      ? '请至少选 1 件'
      : isEdit
        ? !changed
          ? '未做修改'
          : `保存修改（${resolvedPicked.length} 件）`
        : `${draft.logType === 'planned' ? '加入计划' : '记入今天'}（${resolvedPicked.length} 件）`

  return (
    <ItemPickerSheetFrame
      titleId="wear-editor-sheet-title"
      title={title}
      badge={dateLabel}
      drag={drag}
      banner={
        willDetachOutfit ? (
          <div className="px-4 py-2 bg-sunken border-b border-line flex items-center gap-2 text-caption text-fg-secondary shrink-0">
            <Info size={14} strokeWidth={2.2} className="text-accent-fg shrink-0" aria-hidden />
            <span className="min-w-0 truncate">
              改完单品后将独立记录，不影响原搭配「{draft.outfitName}」
            </span>
          </div>
        ) : undefined
      }
      error={error}
      submitLabel={submitLabel}
      submitDisabled={!canSubmit}
      submitting={saving}
      closeDisabled={saving}
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <WearItemPicker
        items={allItems}
        selected={resolvedPicked}
        onToggle={toggle}
        loading={wardrobe.isLoading}
        retry={wardrobe.isError ? () => void wardrobe.refetch() : undefined}
        hasWeatherFilter={suitable.hasFilter}
        suitableIds={suitable.ids}
        suitableLoading={suitable.isLoading}
        disabled={saving}
      />
    </ItemPickerSheetFrame>
  )
}
