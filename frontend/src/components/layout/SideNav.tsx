import { motion } from 'framer-motion'
import {
  BarChart3,
  CalendarDays,
  Palette,
  ShoppingBag,
  Shuffle,
  Sparkles,
  type LucideIcon,
} from 'lucide-react'
import { SPRING_SNAPPY } from '../../lib/motion'

export interface SideNavTab {
  key: string
  to: string
  label: string
  icon: LucideIcon
}

interface StudioLink {
  to: string
  label: string
  icon: LucideIcon
}

const STUDIO_LINKS: StudioLink[] = [
  { to: '/canvas', label: '自由画布', icon: Palette },
  { to: '/styling', label: '灵感试搭', icon: Shuffle },
  { to: '/calendar', label: '穿搭日历', icon: CalendarDays },
  { to: '/stats', label: '衣柜数据', icon: BarChart3 },
  { to: '/buy-check', label: '想买这件？', icon: ShoppingBag },
]

export function SideNav({
  tabs,
  activeTab,
  pathname,
  canAsk,
  advisorOpen,
  onNavigate,
  onOpenAdvisor,
}: {
  tabs: readonly SideNavTab[]
  activeTab: string
  pathname: string
  canAsk: boolean
  advisorOpen: boolean
  onNavigate: (to: string) => void
  onOpenAdvisor: () => void
}) {
  return (
    <aside
      aria-label="主导航侧栏"
      className="hidden md:flex fixed inset-y-0 left-0 z-30 flex-col w-[var(--nav-rail-w)] lg:w-[var(--nav-sidebar-w)] side-nav-surface pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]"
    >
      {/* 品牌徽章 */}
      <div className="px-3 lg:px-4 pt-5 pb-4 shrink-0">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          aria-label="回到今日首页"
          title="OOTD Studio"
          className="w-full flex items-center justify-center lg:justify-start gap-2.5 rounded-xl p-1 pressable"
        >
          <img
            src="/favicon.svg?v=2"
            alt=""
            aria-hidden="true"
            width={40}
            height={40}
            className="w-10 h-10 rounded-[10px] shrink-0 shadow-hard-sm"
          />
          <span className="hidden lg:flex flex-col items-start min-w-0 leading-none">
            <span className="display-title text-[16px] tracking-tight text-fg truncate">
              OOTD Studio
            </span>
            <span className="font-mono text-[10px] font-bold tracking-[0.08em] text-fg-tertiary mt-1">
              STYLE STUDIO
            </span>
          </span>
        </button>
      </div>

      {/* 主导航 */}
      <nav aria-label="宽屏主导航" className="px-2.5 lg:px-3 space-y-1 shrink-0">
        {tabs.map((tab) => {
          const Icon = tab.icon
          const active = activeTab === tab.key
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => onNavigate(tab.to)}
              aria-current={active ? 'page' : undefined}
              title={tab.label}
              className={`relative w-full min-h-[48px] lg:min-h-[44px] px-1 lg:px-3.5 rounded-2xl lg:rounded-xl flex flex-col lg:flex-row items-center justify-center lg:justify-start gap-1 lg:gap-3 transition-colors ${
                active ? 'text-[#0b0c0f]' : 'text-fg-secondary hover:text-fg hover:bg-sunken'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="side-nav-pill"
                  transition={SPRING_SNAPPY}
                  className="dock-pill-glass absolute inset-0 rounded-2xl lg:rounded-xl"
                  aria-hidden="true"
                />
              )}
              <Icon size={18} strokeWidth={active ? 2.4 : 1.9} className="relative z-10 shrink-0" />
              <span className="relative z-10 text-[10px] lg:text-[14px] font-bold leading-none lg:leading-tight truncate">
                {tab.label}
              </span>
            </button>
          )
        })}
      </nav>

      {/* 工作台快捷入口 */}
      <div className="mt-5 pt-4 mx-2.5 lg:mx-3 border-t border-line flex-1 min-h-0 overflow-y-auto no-scrollbar">
        <div className="hidden lg:block px-2.5 mb-2 font-mono text-[10px] font-bold tracking-[0.08em] text-fg-tertiary uppercase">
          Studio
        </div>
        <div className="space-y-1">
          {STUDIO_LINKS.map((item) => {
            const Icon = item.icon
            const active = pathname.startsWith(item.to)
            return (
              <button
                key={item.to}
                type="button"
                onClick={() => onNavigate(item.to)}
                aria-current={active ? 'page' : undefined}
                title={item.label}
                className={`w-full min-h-[42px] lg:min-h-[40px] px-1 lg:px-3 rounded-xl flex items-center justify-center lg:justify-start gap-2.5 transition-colors border-[1.5px] ${
                  active
                    ? 'bg-sunken text-fg border-line-strong'
                    : 'bg-transparent text-fg-secondary border-transparent hover:text-fg hover:bg-sunken'
                }`}
              >
                <Icon
                  size={16}
                  strokeWidth={active ? 2.3 : 1.9}
                  className={`shrink-0 ${active ? 'text-accent-fg' : ''}`}
                />
                <span className="hidden lg:inline text-body-sm font-bold truncate">{item.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* 底部 AI 顾问触发按钮 */}
      {canAsk && (
        <div className="px-2.5 lg:px-3 pt-3 pb-4 shrink-0">
          <button
            type="button"
            aria-haspopup="dialog"
            aria-expanded={advisorOpen}
            title="衣橱顾问"
            onClick={onOpenAdvisor}
            className={`dock-advisor-glass pressable w-12 h-12 lg:w-full lg:h-12 mx-auto rounded-2xl text-accent-violet-ink flex items-center justify-center gap-2 transition-transform ${
              advisorOpen ? 'ring-2 ring-accent ring-offset-2 ring-offset-[var(--bg-elevated)]' : ''
            }`}
          >
            <Sparkles size={19} strokeWidth={2.3} className="shrink-0" />
            <span className="hidden lg:inline text-body-sm font-extrabold">衣橱顾问</span>
          </button>
        </div>
      )}
    </aside>
  )
}
