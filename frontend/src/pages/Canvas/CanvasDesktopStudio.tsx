import type { MutableRefObject, RefObject } from 'react'
import type Konva from 'konva'
import { format } from 'date-fns'
import { Stage, Layer, Image as KImage, Line, Rect, Transformer } from 'react-konva'
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Copy,
  Pencil,
  Plus,
  Redo2,
  Sparkles,
  Trash2,
  Undo2,
  Wand2,
  X,
} from 'lucide-react'
import {
  BACKDROP_GROUPS,
  getBackdropForGroupAndTone,
  getBackdropInfo,
  type BackdropInfo,
  type BackdropTone,
} from '../../lib/outfitLayout'
import type { CanvasLayer } from '../../stores/canvasStore'
import { AiSpinner } from '../../components/ui/AiLoading'
import { ItemThumb } from '../../components/ui/primitives'
import { CanvasInlinePicker } from '../../components/outfit/CanvasInlinePicker'

const CW = 1080
const CH = 1440
const SNAP_THRESHOLD = 10
const ROTATION_SNAPS = [
  0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165, 180, -15, -30, -45, -60, -75, -90, -105, -120, -135, -150, -165,
]

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v))
}

export interface CanvasDesktopStudioProps {
  stageWrapRef: RefObject<HTMLDivElement>
  titleInputRef: RefObject<HTMLInputElement>
  imageNodeRefs: MutableRefObject<Record<string, Konva.Image | null>>
  trRef: MutableRefObject<Konva.Transformer | null>
  stageWidth: number
  scale: number
  layers: CanvasLayer[]
  selectedId: string | null
  outfitId?: string | null
  routeOutfitId: string | null
  name: string
  namePlaceholder: string
  createdAtDate: Date | null
  titleFocused: boolean
  occasions: string[]
  occasionsDict: { key: string; name_zh: string }[]
  activeBgInfo: BackdropInfo
  effectiveTheme: BackdropTone
  bg: string
  bgImg?: HTMLImageElement
  images: Record<string, HTMLImageElement>
  guides: { v: boolean; h: boolean }
  dragOutside: boolean
  bgToast: string | null
  saveError: string
  missingCount: number
  saving: boolean
  hasActiveRenderForOutfit: boolean
  canUndo: boolean
  canRedo: boolean
  onSetTitleFocused: (focused: boolean) => void
  onChangeName: (name: string) => void
  onRequestLeave: () => void
  onOpenRender: () => void
  onOpenPickerModal: () => void
  onSave: () => void
  onAutoArrange: () => void
  onSelectBackdrop: (key: string) => void
  onToggleOccasion: (key: string) => void
  onDuplicate: () => void
  onOpenDelete: () => void
  onUndo: () => void
  onRedo: () => void
  onSelectLayer: (clientId: string | null) => void
  onMoveLayer: (clientId: string, dir: 'up' | 'down') => void
  onRemoveLayer: (clientId: string) => void
  onUpdateLayer: (clientId: string, patch: Partial<CanvasLayer>) => void
  onApplyPickerLayers: (nextLayers: CanvasLayer[], nextSelectedId: string | null) => void
  onSetGuides: (guides: { v: boolean; h: boolean }) => void
  onSetDragOutside: (outside: boolean) => void
}

export function CanvasDesktopStudio({
  stageWrapRef,
  titleInputRef,
  imageNodeRefs,
  trRef,
  stageWidth,
  scale,
  layers,
  selectedId,
  outfitId,
  routeOutfitId,
  name,
  namePlaceholder,
  createdAtDate,
  titleFocused,
  occasions,
  occasionsDict,
  activeBgInfo,
  effectiveTheme,
  bg,
  bgImg,
  images,
  guides,
  dragOutside,
  bgToast,
  saveError,
  missingCount,
  saving,
  hasActiveRenderForOutfit,
  canUndo,
  canRedo,
  onSetTitleFocused,
  onChangeName,
  onRequestLeave,
  onOpenRender,
  onOpenPickerModal,
  onSave,
  onAutoArrange,
  onSelectBackdrop,
  onToggleOccasion,
  onDuplicate,
  onOpenDelete,
  onUndo,
  onRedo,
  onSelectLayer,
  onMoveLayer,
  onRemoveLayer,
  onUpdateLayer,
  onApplyPickerLayers,
  onSetGuides,
  onSetDragOutside,
}: CanvasDesktopStudioProps) {
  const isDarkBg = activeBgInfo.tone === 'dark'
  const handleAccent = '#0B0C0F'
  const transformerBorder = isDarkBg ? '#C8FF2E' : '#0B0C0F'
  const handleFill = '#C8FF2E'
  const guideColor = isDarkBg ? '#00F0FF' : '#A855F7'
  const hair = 1 / scale

  const selectedIndex = layers.findIndex((l) => l.clientId === selectedId)
  const selected = selectedIndex >= 0 ? layers[selectedIndex] : undefined
  const isAtBottom = selectedIndex <= 0
  const isAtTop = selectedIndex >= layers.length - 1
  const layersTopFirst = [...layers].reverse()

  return (
    <div className="h-[calc(100dvh-env(safe-area-inset-top))] flex flex-col overflow-hidden">
      {/* 顶部工作室栏（随页面非 fixed/sticky，三栏定高工作台内自然置顶） */}
      <header className="px-5 py-3 border-b-2 border-line-hard bg-elevated flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-2.5 lg:gap-3 min-w-0 flex-1">
          <button
            type="button"
            className="btn-icon min-w-[38px] min-h-[38px] shrink-0"
            aria-label="关闭画布"
            onClick={onRequestLeave}
          >
            <ArrowLeft size={18} strokeWidth={2.2} />
          </button>

          <div
            className="canvas-title-bar min-w-0 max-w-[220px] lg:max-w-[320px] py-1.5 min-h-[38px] text-[16px]"
            data-title={name || namePlaceholder}
            onClick={() => titleInputRef.current?.focus()}
          >
            <input
              ref={titleInputRef}
              type="text"
              className="canvas-title-input"
              placeholder={namePlaceholder}
              aria-label="搭配名称"
              maxLength={50}
              value={name}
              onFocus={() => onSetTitleFocused(true)}
              onBlur={() => onSetTitleFocused(false)}
              onChange={(e) => onChangeName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur()
              }}
            />
            {titleFocused && name ? (
              <button
                type="button"
                aria-label="清空搭配名称"
                onMouseDown={(e) => e.preventDefault()}
                onClick={(e) => {
                  e.stopPropagation()
                  onChangeName('')
                  titleInputRef.current?.focus()
                }}
                className="w-6 h-6 rounded-md inline-flex items-center justify-center text-fg-tertiary hover:text-fg hover:bg-sunken shrink-0 transition-colors"
              >
                <X size={14} strokeWidth={2.2} />
              </button>
            ) : (
              <Pencil
                size={14}
                strokeWidth={2.2}
                className={`shrink-0 pointer-events-none transition-colors ${
                  titleFocused ? 'text-accent-fg' : 'text-fg-tertiary'
                }`}
                aria-hidden
              />
            )}
          </div>

          {createdAtDate && (
            <span
              aria-label="创建日期（只读）"
              title={format(createdAtDate, 'yyyy年M月d日 HH:mm')}
              className="ml-auto shrink-0 text-caption font-semibold tabular text-fg-tertiary select-text cursor-default whitespace-nowrap"
            >
              创建于 {format(createdAtDate, 'yyyy.MM.dd')}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            data-tone="lime"
            className="xl:hidden btn-ghost min-h-[38px] px-3 text-caption whitespace-nowrap"
            onClick={onOpenPickerModal}
          >
            <Plus size={15} strokeWidth={2.6} className="text-accent-fg shrink-0" aria-hidden />
            选衣服
          </button>

          <button
            type="button"
            title="一键智能整理构图"
            aria-label="自动排版"
            disabled={!layers.length}
            className="btn-ghost min-h-[38px] px-3 text-caption whitespace-nowrap disabled:opacity-35"
            onClick={onAutoArrange}
          >
            <Wand2 size={14} strokeWidth={2.2} className="shrink-0" aria-hidden />
            自动排版
          </button>

          {routeOutfitId && outfitId === routeOutfitId && (
            <button
              type="button"
              className="btn-violet min-h-[38px] px-3 text-caption whitespace-nowrap shrink-0"
              onClick={onOpenRender}
            >
              {hasActiveRenderForOutfit ? (
                <AiSpinner size={14} />
              ) : (
                <Sparkles size={14} strokeWidth={2.2} />
              )}
              {hasActiveRenderForOutfit ? '渲染中' : 'AI 效果图'}
            </button>
          )}

          <button
            type="button"
            className="btn-primary min-h-[38px] px-5 text-body-sm whitespace-nowrap shrink-0"
            disabled={!layers.length || saving}
            onClick={onSave}
          >
            {saving ? '保存中' : '保存'}
          </button>
        </div>
      </header>

      {/* 主体：保留左侧导航栏，窄宽屏两栏 / xl+ 三栏 */}
      <div className="flex-1 min-h-0 grid md:grid-cols-[minmax(0,1fr)_264px] lg:grid-cols-[minmax(0,1fr)_280px] xl:grid-cols-[276px_minmax(0,1fr)_276px] 2xl:grid-cols-[312px_minmax(0,1fr)_300px]">
        {/* 左栏：xl+ 宽屏常驻衣橱选衣 */}
        <aside
          aria-label="衣橱选衣面板"
          className="hidden xl:flex flex-col min-h-0 border-r-2 border-line-hard canvas-studio-panel"
        >
          <CanvasInlinePicker
            layers={layers}
            selectedLayerId={selectedId}
            onApply={onApplyPickerLayers}
          />
        </aside>

        {/* 中栏：自适应放大拼贴舞台 */}
        <section aria-label="拼贴画布舞台" className="relative min-w-0 min-h-0 flex flex-col items-center justify-center p-5 overflow-hidden">
          {(saveError || missingCount > 0) && (
            <div className="absolute top-3 inset-x-5 z-20 flex flex-col gap-2 max-w-[560px] mx-auto">
              {saveError && (
                <p
                  role="alert"
                  className="px-3.5 py-2 rounded-xl border-2 border-danger bg-elevated text-danger text-caption font-bold shadow-hard-sm"
                >
                  {saveError}
                </p>
              )}
              {missingCount > 0 && (
                <p
                  role="status"
                  className="px-3.5 py-2 rounded-xl border-2 border-line-hard bg-elevated text-fg-secondary text-caption font-semibold shadow-hard-sm"
                >
                  有 {missingCount} 件单品已从衣橱删除，保存后将移出此穿搭
                </p>
              )}
            </div>
          )}

          <div ref={stageWrapRef} className="w-full h-full flex items-center justify-center min-h-0">
            <div
              className="sticker-card relative overflow-hidden transition-colors shrink-0"
              style={{
                width: stageWidth,
                borderColor: dragOutside ? 'var(--semantic-danger)' : undefined,
              }}
            >
              <Stage
                width={stageWidth}
                height={Math.round(stageWidth * (CH / CW))}
                scaleX={scale}
                scaleY={scale}
                onMouseDown={(e) => {
                  if (e.target === e.target.getStage() || e.target.name() === 'canvas-bg') onSelectLayer(null)
                }}
                onTouchStart={(e) => {
                  if (e.target === e.target.getStage() || e.target.name() === 'canvas-bg') onSelectLayer(null)
                }}
              >
                <Layer>
                  <Rect name="canvas-bg" x={0} y={0} width={CW} height={CH} fill={bg} />
                  {bgImg && (
                    <KImage name="canvas-bg" image={bgImg} x={0} y={0} width={CW} height={CH} />
                  )}

                  {layers.map((l) => {
                    if (l.missing) return null
                    const isDraggingSelected = dragOutside && l.clientId === selectedId
                    return (
                      <KImage
                        key={l.clientId}
                        ref={(node) => {
                          imageNodeRefs.current[l.clientId] = node
                        }}
                        image={images[l.clientId]}
                        x={l.pos_x}
                        y={l.pos_y}
                        offsetX={l.width / 2}
                        offsetY={l.height / 2}
                        width={l.width}
                        height={l.height}
                        rotation={l.rotation}
                        scaleX={l.flip_h ? -1 : 1}
                        scaleY={1}
                        shadowColor={isDarkBg ? 'rgba(0, 0, 0, 0.78)' : 'rgba(14, 16, 22, 0.28)'}
                        shadowBlur={isDarkBg ? 28 : 24}
                        shadowOffsetX={isDarkBg ? 6 : 8}
                        shadowOffsetY={16}
                        shadowOpacity={isDarkBg ? 0.94 : 0.85}
                        opacity={isDraggingSelected ? 0.45 : 1}
                        draggable
                        onClick={() => onSelectLayer(l.clientId)}
                        onTap={() => onSelectLayer(l.clientId)}
                        onDragStart={() => onSelectLayer(l.clientId)}
                        onDragMove={(e) => {
                          const node = e.target
                          let nx = node.x()
                          let ny = node.y()
                          const snapV = Math.abs(nx - CW / 2) <= SNAP_THRESHOLD
                          const snapH = Math.abs(ny - CH / 2) <= SNAP_THRESHOLD
                          if (snapV) {
                            nx = CW / 2
                            node.x(nx)
                          }
                          if (snapH) {
                            ny = CH / 2
                            node.y(ny)
                          }
                          onSetGuides({ v: snapV, h: snapH })
                          onSetDragOutside(nx < -50 || nx > CW + 50 || ny < -50 || ny > CH + 50)
                        }}
                        onDragEnd={(e) => {
                          const node = e.target
                          const nx = node.x()
                          const ny = node.y()
                          onSetGuides({ v: false, h: false })
                          onSetDragOutside(false)
                          if (nx < -50 || nx > CW + 50 || ny < -50 || ny > CH + 50) {
                            onRemoveLayer(l.clientId)
                            return
                          }
                          const cx = clamp(nx, 0, CW)
                          const cy = clamp(ny, 0, CH)
                          node.x(cx)
                          node.y(cy)
                          onUpdateLayer(l.clientId, { pos_x: Math.round(cx), pos_y: Math.round(cy) })
                        }}
                        onTransformEnd={(e) => {
                          const node = e.target
                          const sx = Math.abs(node.scaleX())
                          const sy = Math.abs(node.scaleY())
                          const nextW = clamp(l.width * sx, 80, CW * 1.4)
                          const nextH = clamp(l.height * sy, 80, CH * 1.4)
                          node.scaleX(l.flip_h ? -1 : 1)
                          node.scaleY(1)
                          const cx = clamp(node.x(), 0, CW)
                          const cy = clamp(node.y(), 0, CH)
                          node.x(cx)
                          node.y(cy)
                          onUpdateLayer(l.clientId, {
                            pos_x: Math.round(cx),
                            pos_y: Math.round(cy),
                            width: Math.round(nextW),
                            height: Math.round(nextH),
                            rotation: Math.round(node.rotation()),
                          })
                        }}
                      />
                    )
                  })}

                  {guides.v && (
                    <Line
                      points={[CW / 2, 0, CW / 2, CH]}
                      stroke={guideColor}
                      strokeWidth={hair * 1.5}
                      listening={false}
                    />
                  )}
                  {guides.h && (
                    <Line
                      points={[0, CH / 2, CW, CH / 2]}
                      stroke={guideColor}
                      strokeWidth={hair * 1.5}
                      listening={false}
                    />
                  )}

                  <Transformer
                    ref={(node) => {
                      trRef.current = node
                    }}
                    rotateEnabled
                    keepRatio
                    enabledAnchors={['top-left', 'top-right', 'bottom-left', 'bottom-right']}
                    rotationSnaps={ROTATION_SNAPS}
                    rotationSnapTolerance={5}
                    rotateAnchorOffset={26}
                    borderStroke={transformerBorder}
                    borderStrokeWidth={1.5}
                    anchorFill={handleFill}
                    anchorStroke={handleAccent}
                    anchorStrokeWidth={1.5}
                    anchorSize={12}
                    anchorCornerRadius={2}
                    padding={2}
                    boundBoxFunc={(oldBox, newBox) => {
                      if (Math.abs(newBox.width) < 40 || Math.abs(newBox.height) < 40) return oldBox
                      return newBox
                    }}
                  />
                </Layer>
              </Stage>

              {bgToast && (
                <div className="pointer-events-none absolute top-3 right-3 z-20">
                  <span className="sticker-badge sticker-badge-dark bg-[#0C0D10]/90 text-[#F6F7F2] border-line-strong">
                    {bgToast}
                  </span>
                </div>
              )}

              {dragOutside && (
                <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
                  <span className="sticker-badge bg-danger text-white border-[#0b0c0f]">松手删除单品</span>
                </div>
              )}

              {layers.length === 0 && (
                <button
                  type="button"
                  onClick={onOpenPickerModal}
                  className={`absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 transition-colors ${
                    isDarkBg ? 'text-[#F6F7F2]/90' : 'text-[#0b0c0f]/80'
                  }`}
                >
                  <span
                    className={`w-12 h-12 rounded-xl bg-accent border-2 border-[#0b0c0f] shadow-hard-sm flex items-center justify-center text-[#0b0c0f] ${
                      isDarkBg ? 'ring-1 ring-white/20' : ''
                    }`}
                  >
                    <Plus size={22} strokeWidth={2.5} />
                  </span>
                  <span
                    className={`text-body-sm font-bold px-3 py-1 rounded-md ${
                      isDarkBg ? 'bg-[#0C0D10]/55 text-[#F6F7F2]' : 'text-[#0b0c0f]/80'
                    }`}
                  >
                    <span className="hidden xl:inline">从左侧衣橱点选衣服开始拼贴</span>
                    <span className="xl:hidden">点这里选衣服开始拼贴</span>
                  </span>
                </button>
              )}

              <div
                role="group"
                aria-label="画布撤销与重做"
                onMouseDown={(e) => e.stopPropagation()}
                onTouchStart={(e) => e.stopPropagation()}
                className={`canvas-history-pill absolute bottom-3 right-3 z-20 transition-opacity duration-150 ${
                  dragOutside ? 'opacity-0 pointer-events-none' : 'opacity-100'
                }`}
              >
                <button
                  type="button"
                  className="canvas-history-btn"
                  aria-label="撤销"
                  disabled={!canUndo}
                  onClick={onUndo}
                >
                  <Undo2 size={15} strokeWidth={2.2} />
                </button>
                <span className="w-px h-4 bg-line shrink-0" aria-hidden />
                <button
                  type="button"
                  className="canvas-history-btn"
                  aria-label="重做"
                  disabled={!canRedo}
                  onClick={onRedo}
                >
                  <Redo2 size={15} strokeWidth={2.2} />
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* 右栏：常驻属性与图层面板 */}
        <aside
          aria-label="画布属性面板"
          className="flex flex-col min-h-0 border-l-2 border-line-hard canvas-studio-panel overflow-y-auto no-scrollbar p-4 space-y-4"
        >
          {/* 画布图层栈 */}
          <section aria-label="画布图层" className="sticker-card card-flat p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="display-title text-[14px]">画布图层</h2>
              <span className="font-mono text-[11px] font-bold text-fg-tertiary tabular">
                {layers.length} 件
              </span>
            </div>

            {selected && (
              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-sunken border border-line">
                <button
                  type="button"
                  className="btn-ghost border-0 shadow-none bg-transparent hover:bg-elevated min-h-[30px] px-1 text-[11px] disabled:opacity-35"
                  aria-label="下移一层"
                  disabled={isAtBottom}
                  onClick={() => onMoveLayer(selected.clientId, 'down')}
                >
                  <ChevronDown size={14} strokeWidth={2.2} aria-hidden />
                  下移
                </button>
                <button
                  type="button"
                  className="btn-ghost border-0 shadow-none bg-transparent hover:bg-elevated min-h-[30px] px-1 text-[11px] disabled:opacity-35"
                  aria-label="上移一层"
                  disabled={isAtTop}
                  onClick={() => onMoveLayer(selected.clientId, 'up')}
                >
                  <ChevronUp size={14} strokeWidth={2.2} aria-hidden />
                  上移
                </button>
                <button
                  type="button"
                  className="btn-ghost border-0 shadow-none bg-transparent hover:bg-elevated min-h-[30px] px-1 text-[11px] text-danger-muted"
                  aria-label="删除元素"
                  onClick={() => onRemoveLayer(selected.clientId)}
                >
                  <Trash2 size={13} strokeWidth={2.2} aria-hidden />
                  删除
                </button>
              </div>
            )}

            {layersTopFirst.length === 0 ? (
              <p className="text-caption text-fg-tertiary py-2">添加衣物后可在此调整叠放顺序</p>
            ) : (
              <ul className="space-y-1.5 max-h-[240px] overflow-y-auto no-scrollbar">
                {layersTopFirst.map((l) => {
                  const isSel = l.clientId === selectedId
                  return (
                    <li key={l.clientId}>
                      <button
                        type="button"
                        onClick={() => onSelectLayer(l.clientId)}
                        className={`w-full flex items-center gap-2.5 p-1.5 rounded-lg border-[1.5px] text-left transition-colors ${
                          isSel
                            ? 'bg-accent-weak border-[var(--line-focus)] text-fg'
                            : 'bg-base border-line hover:border-line-strong text-fg-secondary hover:text-fg'
                        }`}
                      >
                        <ItemThumb
                          src={l.image}
                          alt={l.name}
                          className="w-8 h-10 shrink-0"
                          flat
                        />
                        <span className="text-caption font-bold truncate flex-1 min-w-0">
                          {l.name}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          {/* 画布背景风格（常驻展开） */}
          <section aria-label="画布背景风格" className="sticker-card card-flat p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="display-title text-[14px]">背景风格</h2>
              <span className="font-mono text-[10px] font-bold text-fg-tertiary">
                {activeBgInfo.label}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {BACKDROP_GROUPS.map((g) => {
                const key = getBackdropForGroupAndTone(g.group, effectiveTheme)
                const info = getBackdropInfo(key, effectiveTheme)
                const on = activeBgInfo.group === g.group
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => onSelectBackdrop(key)}
                    className={`flex flex-col items-center gap-1 p-1 rounded-lg border-2 transition-colors ${
                      on
                        ? 'border-[var(--line-focus)] bg-accent-weak'
                        : 'border-line bg-sunken hover:border-line-strong'
                    }`}
                  >
                    <span
                      className="w-full aspect-[4/3] rounded-[4px] border border-line-strong block"
                      style={{
                        backgroundColor: info.fallbackHex,
                        backgroundImage: info.swatchBackground,
                        backgroundSize: info.swatchBackgroundSize || '100% 100%',
                        backgroundPosition: 'center',
                      }}
                    />
                    <span
                      className={`text-[10px] leading-tight font-bold truncate max-w-full ${
                        on ? 'text-fg' : 'text-fg-secondary'
                      }`}
                    >
                      {g.label}
                    </span>
                  </button>
                )
              })}
            </div>
          </section>

          {/* 适用场合（常驻） */}
          {occasionsDict.length > 0 && (
            <section aria-label="适用场合" className="sticker-card card-flat p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="display-title text-[14px]">适用场合</h2>
                {occasions.length > 0 ? (
                  <span className="sticker-badge sticker-badge-acid tabular">
                    已选 {occasions.length}
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-fg-tertiary">选填</span>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {occasionsDict.map((o) => {
                  const on = occasions.includes(o.key)
                  return (
                    <button
                      key={o.key}
                      type="button"
                      aria-pressed={on}
                      className={`chip min-h-[30px] px-2.5 text-caption ${on ? 'chip-on' : ''}`}
                      onClick={() => onToggleOccasion(o.key)}
                    >
                      {o.name_zh}
                    </button>
                  )
                })}
              </div>
            </section>
          )}

          {/* 搭配管理 */}
          {outfitId && (
            <section aria-label="搭配管理" className="grid grid-cols-2 gap-2 pt-1 mt-auto">
              <button
                type="button"
                disabled={saving}
                className="btn-ghost min-h-[40px] px-2.5 text-caption"
                onClick={onDuplicate}
              >
                <Copy size={14} strokeWidth={2.2} aria-hidden />
                复制搭配
              </button>
              <button
                type="button"
                disabled={saving}
                className="btn-danger btn-danger-muted pressable min-h-[40px] px-2.5 text-caption bg-elevated"
                onClick={onOpenDelete}
              >
                <Trash2 size={14} strokeWidth={2.2} aria-hidden />
                删除搭配
              </button>
            </section>
          )}
        </aside>
      </div>
    </div>
  )
}
