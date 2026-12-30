import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { weatherApi } from '../../api'
import { useMe } from '../../hooks/useMe'
import { usePickerItems, type PickerItem } from '../../hooks/usePickerItems'
import { useSuitableItemIds, type WeatherSuitableFilter } from '../../hooks/useSuitableItemIds'
import {
  MAX_CANVAS_LAYERS,
  countResultingCanvasLayers,
  layersToInitialPickerItems,
  reconcileCanvasLayers,
  resolveCanvasPickerSubmitState,
  type CanvasPickerItemLike,
} from '../../lib/canvasPicker'
import type { CanvasLayer } from '../../stores/canvasStore'
import { BottomSheet, type SheetDragProps } from '../ui/BottomSheet'
import { ItemPickerSheetFrame, WearItemPicker, type WearPickItem } from '../wear/WearItemPicker'

export function CanvasItemPickerSheet({
  open,
  layers,
  selectedLayerId,
  onClose,
  onApply,
}: {
  open: boolean
  layers: readonly CanvasLayer[]
  selectedLayerId: string | null
  onClose: () => void
  onApply: (nextLayers: CanvasLayer[], nextSelectedId: string | null) => void
}) {
  const [wasOpen, setWasOpen] = useState(open)
  const [session, setSession] = useState(0)

  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) setSession((s) => s + 1)
  }

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      sizing="snap"
      initialSnap="full"
      desktopMaxWidthClass="md:max-w-[680px]"
      ariaLabelledBy="canvas-picker-sheet-title"
      zClassName="z-50"
    >
      {({ drag }) => (
        <CanvasItemPickerContent
          key={session}
          open={open}
          layers={layers}
          selectedLayerId={selectedLayerId}
          drag={drag}
          onClose={onClose}
          onApply={onApply}
        />
      )}
    </BottomSheet>
  )
}

function CanvasItemPickerContent({
  open,
  layers,
  selectedLayerId,
  drag,
  onClose,
  onApply,
}: {
  open: boolean
  layers: readonly CanvasLayer[]
  selectedLayerId: string | null
  drag: SheetDragProps
  onClose: () => void
  onApply: (nextLayers: CanvasLayer[], nextSelectedId: string | null) => void
}) {
  const [snapshot] = useState(() => ({
    layers,
    selectedLayerId,
    initialItems: layersToInitialPickerItems(layers),
  }))

  const { data: me } = useMe()
  const hasCity = me?.profile?.latitude != null && me?.profile?.longitude != null
  const weather = useQuery({
    queryKey: ['weather'],
    queryFn: weatherApi.current,
    retry: false,
    enabled: open && hasCity,
  })
  const advice = hasCity ? weather.data?.advice : undefined
  const warmth = advice?.warmth_range
  const weatherFilter = useMemo<WeatherSuitableFilter | null>(
    () =>
      warmth
        ? {
            warmth_min: warmth.min,
            warmth_max: warmth.max,
            avoid_suede: advice?.avoid_suede,
          }
        : null,
    [warmth, advice?.avoid_suede],
  )

  const wardrobe = usePickerItems(open, true)
  const suitable = useSuitableItemIds(weatherFilter, open)

  const [picked, setPicked] = useState<CanvasPickerItemLike[]>(() => snapshot.initialItems)
  const [error, setError] = useState('')

  const allItems = useMemo(() => (wardrobe.data?.items || []) as PickerItem[], [wardrobe.data])
  const byId = useMemo(() => new Map(allItems.map((it) => [it.id, it])), [allItems])

  const resolvedPicked = useMemo<CanvasPickerItemLike[]>(
    () =>
      picked.map((it) => {
        const full = byId.get(it.id)
        return full ? { ...it, ...full } : it
      }),
    [picked, byId],
  )

  const initialIds = useMemo(() => snapshot.initialItems.map((it) => it.id), [snapshot.initialItems])
  const currentIds = useMemo(() => resolvedPicked.map((it) => it.id), [resolvedPicked])
  const { canSubmit, label: submitLabel } = useMemo(
    () => resolveCanvasPickerSubmitState(initialIds, currentIds),
    [initialIds, currentIds],
  )

  function toggle(item: WearPickItem) {
    if (picked.some((x) => x.id === item.id)) {
      setError('')
      setPicked((cur) => cur.filter((x) => x.id !== item.id))
      return
    }
    const nextIds = [...picked.map((x) => x.id), item.id]
    if (countResultingCanvasLayers(snapshot.layers, nextIds) > MAX_CANVAS_LAYERS) {
      setError(`单个搭配最多 ${MAX_CANVAS_LAYERS} 件单品`)
      return
    }
    setError('')
    const full = byId.get(item.id)
    setPicked((cur) => (cur.some((x) => x.id === item.id) ? cur : [...cur, full ?? item]))
  }

  function submit() {
    if (!canSubmit) return
    const { layers: nextLayers, selectedId: nextSelectedId } = reconcileCanvasLayers(
      snapshot.layers,
      resolvedPicked,
      Date.now(),
      snapshot.selectedLayerId,
    )
    onApply(nextLayers, nextSelectedId)
    onClose()
  }

  return (
    <ItemPickerSheetFrame
      titleId="canvas-picker-sheet-title"
      title="添加单品"
      badge="自由画布"
      drag={drag}
      error={error}
      submitLabel={submitLabel}
      submitDisabled={!canSubmit}
      onClose={onClose}
      onSubmit={submit}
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
        emptySelectedText="从下方点选单品添加到画布"
      />
    </ItemPickerSheetFrame>
  )
}
