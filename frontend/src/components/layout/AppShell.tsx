import { useQuery } from '@tanstack/react-query'
import { dictApi } from '../../api'
import { useLocation, useNavigate, useOutlet } from 'react-router-dom'
import { Layers, Shirt, Sparkles, Sun, UserRound, type LucideIcon } from 'lucide-react'
import { AnimatePresence, motion } from 'framer-motion'
import { Suspense, useEffect, useRef, useState } from 'react'
import { hasSessionHint } from '../../api/client'
import { useAdvisorSheet } from '../../hooks/useAdvisorSheet'
import { usePrewarmDailySuggestions } from '../../hooks/useDailySuggestions'
import { useMe } from '../../hooks/useMe'
import { useGlobalJobMonitor } from '../../hooks/useGlobalJobMonitor'
import { PAGE_TRANSITION, SPRING_SNAPPY, TAB_TRANSITION } from '../../lib/motion'
import { useAiJobStore } from '../../stores/aiJobStore'
import { isThemeMode, useThemeStore } from '../../stores/themeStore'
import { AmbientBackdrop, resolveBackdropVariant } from './AmbientBackdrop'
import { SideNav } from './SideNav'
import { AdvisorSheet } from '../assistant/AdvisorSheet'
import { HomeBootstrapSkeleton } from '../home/HomeSkeletons'
import { AiJobDock } from '../ui/AiJobDock'

type TabKey = 'today' | 'outfits' | 'wardrobe' | 'me'

interface DockTab {
  key: TabKey
  to: string
  label: string
  icon: LucideIcon
}

const TABS: DockTab[] = [
  { key: 'today', to: '/', label: '今日', icon: Sun },
  { key: 'outfits', to: '/outfits', label: '搭配', icon: Layers },
  { key: 'wardrobe', to: '/wardrobe', label: '衣橱', icon: Shirt },
  { key: 'me', to: '/me', label: '我的', icon: UserRound },
]

function resolveActiveTab(pathname: string): TabKey {
  if (pathname === '/') return 'today'
  if (
    pathname.startsWith('/outfits') ||
    pathname.startsWith('/styling') ||
    pathname.startsWith('/canvas') ||
    pathname.startsWith('/calendar')
  ) {
    return 'outfits'
  }
  if (['/wardrobe', '/items', '/stats', '/buy-check'].some((p) => pathname.startsWith(p))) return 'wardrobe'
  return 'me'
}

export default function AppShell() {
  const { data, isError, refetch, isFetching } = useMe()
  const navigate = useNavigate()
  const location = useLocation()
  // 保留切换前的页面内容，直到淡出完成。
  const outlet = useOutlet()
  const isTabPage = TABS.some((tab) => tab.to === location.pathname)
  const isCanvas = location.pathname === '/canvas'
  const advisor = useAdvisorSheet()
  const activeTab = resolveActiveTab(location.pathname)
  const backdropVariant = resolveBackdropVariant(location.pathname)
  const isHomeRoute = location.pathname === '/'
  const [showHomeBootstrap, setShowHomeBootstrap] = useState(() => hasSessionHint())
  const syncedThemeUserRef = useRef<string | null>(null)
  const advisorResetEpoch = useAiJobStore((s) => s.resetEpoch)
  const monitor = useGlobalJobMonitor(Boolean(data))
  const caps = useQuery({ queryKey: ['ai-capabilities'], queryFn: dictApi.aiCapabilities, enabled: Boolean(data) })
  const canAsk = data?.settings?.ai_enabled && caps.data?.assistant_enabled
  usePrewarmDailySuggestions(data?.id, canAsk && data?.settings?.daily_ai_enabled)

  useEffect(() => {
    if (data || isError || !isHomeRoute) return
    if (hasSessionHint()) {
      setShowHomeBootstrap(true)
      return
    }
    const timer = window.setTimeout(() => setShowHomeBootstrap(true), 140)
    return () => window.clearTimeout(timer)
  }, [data, isError, isHomeRoute])

  useEffect(() => {
    if (!data?.id || syncedThemeUserRef.current === data.id) return
    syncedThemeUserRef.current = data.id
    const serverTheme = data.settings?.theme_mode
    if (isThemeMode(serverTheme) && useThemeStore.getState().mode !== serverTheme) {
      useThemeStore.getState().setMode(serverTheme)
    }
  }, [data?.id, data?.settings?.theme_mode])

  if (!data) {
    return (
      <div className="min-h-[100dvh] w-full bg-base sm:bg-outer md:bg-base flex justify-center md:block">
        <div className="w-full max-w-[430px] md:max-w-none min-h-[100dvh] bg-base text-fg relative isolate sm:border-x-2 sm:border-line-hard sm:shadow-md md:border-x-0 md:shadow-none overflow-x-clip">
          <AmbientBackdrop variant={backdropVariant} />
          <div
            aria-hidden="true"
            className="pwa-status-shield fixed top-0 inset-x-0 z-40 pointer-events-none"
          />
          {isError ? (
            <div className="relative grid min-h-[100dvh] place-content-center gap-4 px-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-center">
              <p>暂时无法加载账户，请稍后重试</p>
              <button className="btn-primary" disabled={isFetching} onClick={() => void refetch()}>
                {isFetching ? '正在重试…' : '重新加载'}
              </button>
            </div>
          ) : isHomeRoute && showHomeBootstrap ? (
            <HomeBootstrapSkeleton />
          ) : null}
        </div>
      </div>
    )
  }

  const page = (
    <motion.main
      key={location.pathname}
      {...(isTabPage ? TAB_TRANSITION : PAGE_TRANSITION)}
      className={`relative ${
        isCanvas
          ? 'pt-[env(safe-area-inset-top)] pb-[max(16px,env(safe-area-inset-bottom))] md:pb-0 md:pl-[var(--nav-rail-w)] lg:pl-[var(--nav-sidebar-w)]'
          : 'pt-[env(safe-area-inset-top)] pb-[calc(112px+env(safe-area-inset-bottom))] md:pb-10 md:pl-[var(--nav-rail-w)] lg:pl-[var(--nav-sidebar-w)]'
      }`}
    >
      {monitor.needsRefresh && (
        <div role="status" className="relative px-4 md:px-6 lg:px-8 py-2 text-body-sm">
          任务状态更新超时
          <button className="btn-ghost" disabled={monitor.isFetching} onClick={() => void monitor.refetch()}>
            刷新状态
          </button>
        </div>
      )}
      {outlet}
    </motion.main>
  )

  return (
    <div className="min-h-[100dvh] w-full bg-base sm:bg-outer md:bg-base flex justify-center md:block">
      <div className="w-full max-w-[430px] md:max-w-none min-h-[100dvh] bg-base text-fg relative isolate sm:border-x-2 sm:border-line-hard sm:shadow-md md:border-x-0 md:shadow-none overflow-x-clip">
        <AmbientBackdrop variant={backdropVariant} />
        <div
          aria-hidden="true"
          className="pwa-status-shield fixed top-0 inset-x-0 z-40 pointer-events-none"
        />

        <SideNav
          tabs={TABS}
          activeTab={activeTab}
          pathname={location.pathname}
          canAsk={Boolean(canAsk)}
          advisorOpen={advisor.open}
          onNavigate={(to) => navigate(to)}
          onOpenAdvisor={() => advisor.openAdvisor()}
        />

        {/* 懒加载和淡入淡出只影响正文，底栏/侧栏保持挂载。 */}
        <Suspense fallback={null}>
          {isTabPage ? <AnimatePresence mode="wait">{page}</AnimatePresence> : page}
        </Suspense>

        <AiJobDock isCanvas={isCanvas} />

        {/* layoutScroll 让 Motion 按固定底栏的视口坐标测量胶囊，避免切页回顶时产生纵向位移。 */}
        {!isCanvas && (
          <motion.div
            layoutScroll
            className="md:hidden fixed bottom-[max(14px,env(safe-area-inset-bottom))] left-[calc(50%-var(--sheet-scrollbar-comp,0px)/2)] -translate-x-1/2 z-40 w-[calc(100%-24px)] max-w-[406px] flex items-center gap-2.5"
          >
            <nav
              aria-label="主导航"
              className="dock-glass flex-1 min-w-0 h-16 rounded-full p-[7px] flex items-center justify-between gap-1"
            >
              {TABS.map((t) => (
                <DockItem key={t.key} tab={t} active={activeTab === t.key} onGo={() => navigate(t.to)} />
              ))}
            </nav>
            <AnimatePresence initial={false}>
              {canAsk && (
                <motion.div
                  key="advisor"
                  className="shrink-0"
                  initial={{ opacity: 0, scale: 0.6 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={SPRING_SNAPPY}
                >
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-expanded={advisor.open}
                    onClick={() => advisor.openAdvisor()}
                    className="dock-advisor-glass pressable w-16 h-16 rounded-full text-accent-violet-ink flex flex-col items-center justify-center gap-0.5"
                  >
                    <Sparkles size={20} strokeWidth={2.3} />
                    <span className="text-[10px] font-bold leading-none">顾问</span>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        )}

        <AdvisorSheet
          key={advisorResetEpoch}
          open={advisor.open}
          intent={advisor.intent}
          onIntentHandled={advisor.clearIntent}
          onClose={advisor.closeAdvisor}
        />
      </div>
    </div>
  )
}

function DockItem({
  tab,
  active,
  onGo,
}: {
  tab: DockTab
  active: boolean
  onGo: () => void
}) {
  const Icon = tab.icon
  return (
    <button
      type="button"
      onClick={onGo}
      aria-current={active ? 'page' : undefined}
      className={`relative flex-1 min-h-[48px] rounded-[24px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
        active ? 'text-[#0b0c0f]' : 'text-fg-secondary hover:text-fg'
      }`}
    >
      {active && (
        <motion.span
          layoutId="dock-pill"
          transition={SPRING_SNAPPY}
          className="dock-pill-glass absolute inset-0 rounded-[24px]"
          aria-hidden
        />
      )}
      <Icon size={18} strokeWidth={active ? 2.4 : 1.8} className="relative z-10" />
      <span className="relative z-10 text-[10px] font-bold leading-none">{tab.label}</span>
    </button>
  )
}
