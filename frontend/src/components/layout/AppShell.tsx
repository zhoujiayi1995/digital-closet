import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { CalendarDays, Grid2x2, Plus, Sun, UserRound } from 'lucide-react'
import { useMe } from '../../hooks/useMe'
import { useEffect, useState } from 'react'

const NAV = [
  { to: '/', label: '今日', en: 'TODAY', icon: Sun, end: true },
  { to: '/wardrobe', label: '衣橱', en: 'WARDROBE', icon: Grid2x2 },
  { to: '/calendar', label: '日历', en: 'CALENDAR', icon: CalendarDays },
  { to: '/me', label: '我的', en: 'PROFILE', icon: UserRound },
]

export default function AppShell() {
  const { data, isError } = useMe()
  const navigate = useNavigate()
  const location = useLocation()
  const [createOpen, setCreateOpen] = useState(false)

  useEffect(() => {
    if (isError) navigate('/login')
  }, [isError, navigate])

  if (!data) {
    return <div className="min-h-svh bg-base" />
  }

  return (
    <div className="min-h-svh bg-base text-fg">
      <aside className="hidden lg:flex fixed left-0 top-0 h-full w-[200px] flex-col border-r border-line px-6 py-10">
        <div className="label">DIGITAL CLOSET</div>
        <h1 className="serif-display text-[22px] mt-2 mb-12">数字衣柜</h1>
        <nav className="flex flex-col gap-6">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) =>
                `text-left ${isActive ? 'text-fg' : 'text-fg-tertiary'}`
              }
            >
              <div className="label">{n.en}</div>
              <div className="text-[17px] mt-1">{n.label}</div>
            </NavLink>
          ))}
        </nav>
        <button
          className="mt-auto btn-text text-left"
          onClick={() => setCreateOpen(true)}
        >
          创建 →
        </button>
      </aside>

      <main className="lg:ml-[200px] pb-24 lg:pb-12 page-enter" key={location.pathname}>
        <Outlet />
      </main>

      <nav className="lg:hidden fixed bottom-0 inset-x-0 bg-base border-t border-line flex items-end justify-around px-4 pt-2 pb-[max(12px,env(safe-area-inset-bottom))]">
        {NAV.slice(0, 2).map((n) => (
          <NavItem key={n.to} {...n} />
        ))}
        <button
          aria-label="创建"
          className="w-11 h-11 flex items-center justify-center border border-line-strong mb-1"
          onClick={() => setCreateOpen(true)}
        >
          <Plus size={20} strokeWidth={1.5} />
        </button>
        {NAV.slice(2).map((n) => (
          <NavItem key={n.to} {...n} />
        ))}
      </nav>

      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/40" onClick={() => setCreateOpen(false)}>
          <div
            className="absolute bottom-0 inset-x-0 bg-elevated p-6 pb-10"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="label mb-4">CREATE</div>
            <CreateRow label="添加单品" to="/wardrobe?upload=1" onDone={() => setCreateOpen(false)} />
            <CreateRow label="新建搭配" to="/canvas" onDone={() => setCreateOpen(false)} />
            <CreateRow label="AI 搭配" to="/styling" onDone={() => setCreateOpen(false)} />
          </div>
        </div>
      )}
    </div>
  )
}

function NavItem({ to, label, icon: Icon, end }: (typeof NAV)[number]) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        `flex flex-col items-center gap-1 min-w-[44px] min-h-[44px] ${isActive ? 'text-fg' : 'text-fg-tertiary'}`
      }
    >
      <Icon size={20} strokeWidth={1.5} />
      <span className="text-[11px]">{label}</span>
    </NavLink>
  )
}

function CreateRow({ label, to, onDone }: { label: string; to: string; onDone: () => void }) {
  const navigate = useNavigate()
  return (
    <button
      className="w-full text-left py-4 hairline serif-display text-[22px]"
      onClick={() => {
        onDone()
        navigate(to)
      }}
    >
      {label} →
    </button>
  )
}
