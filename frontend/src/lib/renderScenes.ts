export type RenderMode = 'flatlay' | 'model'

export interface RenderScenePresetOption {
  key: string
  label_zh: string
  short_desc_zh: string
  category: string
  tone: string
}

export const FALLBACK_RENDER_SCENE_PRESETS: Record<RenderMode, RenderScenePresetOption[]> = {
  flatlay: [
    {
      key: 'raw_concrete_slab',
      label_zh: '质感微水泥',
      short_desc_zh: '浅灰水泥台面 · 利落侧光',
      category: 'studio',
      tone: 'mid',
    },
    {
      key: 'warm_oak_table',
      label_zh: '日系原木桌',
      short_desc_zh: '浅橡木纹理 · 暖阳窗影',
      category: 'lifestyle',
      tone: 'warm',
    },
    {
      key: 'terrazzo_daylight',
      label_zh: '水磨石日光',
      short_desc_zh: '细腻水磨石 · 明快自然光',
      category: 'lifestyle',
      tone: 'light',
    },
    {
      key: 'slate_dark_studio',
      label_zh: '暗调岩板棚',
      short_desc_zh: '深炭灰岩板 · 立体质感棚光',
      category: 'studio',
      tone: 'dark',
    },
    {
      key: 'brushed_metal_desk',
      label_zh: '拉丝金属台',
      short_desc_zh: '哑光银灰金属 · 冷调工业棚',
      category: 'studio',
      tone: 'mid',
    },
    {
      key: 'linen_editorial',
      label_zh: '自然亚麻布',
      short_desc_zh: '燕麦色亚麻织纹 · 柔光漫射',
      category: 'lifestyle',
      tone: 'warm',
    },
  ],
  model: [
    {
      key: 'city_architectural',
      label_zh: '城市建筑',
      short_desc_zh: '现代建筑广场 · 柔和自然光',
      category: 'location',
      tone: 'mid',
    },
    {
      key: 'cafe_terrace',
      label_zh: '暖阳街角',
      short_desc_zh: '午后街角咖啡廊 · 温暖树影',
      category: 'location',
      tone: 'warm',
    },
    {
      key: 'concrete_gallery',
      label_zh: '极简水泥棚',
      short_desc_zh: '高级灰微水泥 · 雕塑感侧光',
      category: 'studio',
      tone: 'mid',
    },
    {
      key: 'moody_spotlight',
      label_zh: '暗调射灯棚',
      short_desc_zh: '深炭灰影棚 · 高级轮廓光',
      category: 'studio',
      tone: 'dark',
    },
    {
      key: 'street_industrial',
      label_zh: '工业风街头',
      short_desc_zh: '金属卷帘街巷 · 潮流街拍感',
      category: 'location',
      tone: 'mid',
    },
    {
      key: 'coastal_courtyard',
      label_zh: '假日庭院',
      short_desc_zh: '浅石日光庭院 · 轻盈度假感',
      category: 'location',
      tone: 'light',
    },
  ],
}

const USE_PORTRAIT_STORAGE_PREFIX = 'ai-render-use-portrait:'
const RENDER_MODE_STORAGE_PREFIX = 'ai-render-mode:'

export function readRenderModePref(userId?: string | null): RenderMode | null {
  if (!userId || typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(`${RENDER_MODE_STORAGE_PREFIX}${userId}`)
    if (raw === 'flatlay' || raw === 'model') return raw
    return null
  } catch {
    return null
  }
}

export function writeRenderModePref(userId: string | null | undefined, value: RenderMode): void {
  if (!userId || typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(`${RENDER_MODE_STORAGE_PREFIX}${userId}`, value)
  } catch {
    /* ignore storage failures */
  }
}

export function readUsePortraitPref(userId?: string | null): boolean | null {
  if (!userId || typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(`${USE_PORTRAIT_STORAGE_PREFIX}${userId}`)
    if (raw === 'true') return true
    if (raw === 'false') return false
    return null
  } catch {
    return null
  }
}

export function writeUsePortraitPref(userId: string | null | undefined, value: boolean): void {
  if (!userId || typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(`${USE_PORTRAIT_STORAGE_PREFIX}${userId}`, value ? 'true' : 'false')
  } catch {
    /* ignore storage failures */
  }
}

export function filterVisibleRenders<T extends { status?: string | null }>(renders: T[] = []): T[] {
  return renders.filter((r) => r.status !== 'failed')
}

export function resolvePreviewRender<
  T extends { id: string; status?: string | null; is_featured?: boolean },
>(renders: T[], previewId: string | null, showLiveStage: boolean): T | undefined {
  const explicitlySelected = previewId ? renders.find((r) => r.id === previewId) : undefined
  if (explicitlySelected?.status === 'succeeded') return explicitlySelected
  if (showLiveStage) return undefined
  return (
    renders.find((r) => r.status === 'succeeded' && Boolean(r.is_featured)) ||
    renders.find((r) => r.status === 'succeeded')
  )
}

export function resolveNextPreviewIdAfterDelete<
  T extends { id: string; status?: string | null; is_featured?: boolean },
>(renders: T[], deletedId: string): string | null {
  const succeeded = renders.filter((r) => r.status === 'succeeded')
  const deletedIdx = succeeded.findIndex((r) => r.id === deletedId)
  const remaining = succeeded.filter((r) => r.id !== deletedId)
  if (remaining.length === 0) return null
  if (deletedIdx >= 0) {
    return remaining[Math.min(deletedIdx, remaining.length - 1)]?.id ?? remaining[0].id
  }
  const featured = remaining.find((r) => Boolean(r.is_featured))
  return featured ? featured.id : remaining[0].id
}

export function resolveAdjacentRenderId<T extends { id: string }>(
  renders: T[],
  activeId: string | null | undefined,
  delta: -1 | 1,
): string | null {
  if (renders.length < 2) return null
  const idx = activeId ? renders.findIndex((r) => r.id === activeId) : -1
  if (idx < 0) return renders[0]?.id ?? null
  const nextIdx = idx + delta
  if (nextIdx < 0 || nextIdx >= renders.length) return null
  return renders[nextIdx]?.id ?? null
}

export function resolveInitialRenderMode(
  savedPref: RenderMode | null,
  renders: Array<{ mode?: string | null; status?: string | null }> = [],
): RenderMode {
  if (savedPref !== null) return savedPref
  const latestRender = filterVisibleRenders(renders).find(
    (r) => r.mode === 'flatlay' || r.mode === 'model',
  )
  return latestRender?.mode === 'model' ? 'model' : 'flatlay'
}

export function resolveInitialUsePortrait(
  savedPref: boolean | null,
  renders: Array<{ mode?: string | null; used_portrait?: boolean | null; status?: string | null }> = [],
): boolean {
  if (savedPref !== null) return savedPref
  const latestModelRender = filterVisibleRenders(renders).find((r) => r.mode === 'model')
  return Boolean(latestModelRender?.used_portrait)
}

export function resolveRenderScenePresets(
  dictionaries: { render_scene_presets?: Partial<Record<RenderMode, RenderScenePresetOption[]>> } | undefined,
  mode: RenderMode,
): RenderScenePresetOption[] {
  const fromApi = dictionaries?.render_scene_presets?.[mode]
  if (Array.isArray(fromApi) && fromApi.length > 0) {
    const valid = fromApi.filter(
      (item): item is RenderScenePresetOption =>
        Boolean(item && typeof item.key === 'string' && typeof item.label_zh === 'string'),
    )
    if (valid.length > 0) return valid
  }
  return FALLBACK_RENDER_SCENE_PRESETS[mode]
}
