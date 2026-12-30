import { Component, Suspense, type ReactNode } from 'react'
import { Navigate, Route, Routes, useSearchParams } from 'react-router-dom'
import AppShell from './components/layout/AppShell'
import { DuplicateWearDialog } from './components/wear/DuplicateWearDialog'
import { PageScrollReset } from './components/layout/PageScrollReset'
import { advisorIntentFromParams } from './lib/advisorIntent'
import { appErrorCopy, lazyWithReload } from './lib/lazyWithReload'
import AuthPage from './pages/Auth/AuthPage'
import ForgotPasswordPage from './pages/Auth/ForgotPasswordPage'
import ResetPasswordPage from './pages/Auth/ResetPasswordPage'
import HomePage from './pages/Home/HomePage'

class AppErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error) {
    console.error(error)
  }

  render() {
    if (this.state.error) {
      const copy = appErrorCopy(this.state.error)
      return (
        <div className="min-h-[100dvh] w-full bg-base sm:bg-outer md:bg-base flex items-center justify-center px-6 pt-[max(24px,env(safe-area-inset-top))] pb-[max(24px,env(safe-area-inset-bottom))]">
          <div aria-hidden="true" className="pwa-status-shield fixed top-0 inset-x-0 z-40 pointer-events-none" />
          <div role="alert" className="w-full max-w-[360px] sticker-card p-5 text-center space-y-3">
            <h1 className="display-title text-h2">{copy.title}</h1>
            <p className="text-body-sm text-fg-secondary">{copy.body}</p>
            <button type="button" className="btn-primary w-full" onClick={() => window.location.reload()}>
              {copy.action}
            </button>
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

const OutfitsPage = lazyWithReload(() => import('./pages/Outfits/OutfitsPage'))
const WardrobePage = lazyWithReload(() => import('./pages/Wardrobe/WardrobePage'))
const ItemDetailPage = lazyWithReload(() => import('./pages/ItemDetail/ItemDetailPage'))
const CanvasPage = lazyWithReload(() => import('./pages/Canvas/CanvasPage'))
const CalendarPage = lazyWithReload(() => import('./pages/Calendar/CalendarPage'))
const BuyCheckPage = lazyWithReload(() => import('./pages/BuyCheck/BuyCheckPage'))
const StatsPage = lazyWithReload(() => import('./pages/Stats/StatsPage'))
const MePage = lazyWithReload(() => import('./pages/Settings/MePage'))
const StylingPage = lazyWithReload(() => import('./pages/Styling/StylingPage'))

function Fallback() {
  return (
    <div className="min-h-[100dvh] w-full bg-base sm:bg-outer md:bg-base flex justify-center md:block">
      <div aria-hidden="true" className="pwa-status-shield fixed top-0 inset-x-0 z-40 pointer-events-none" />
      <div className="w-full max-w-[430px] md:max-w-none min-h-[100dvh] bg-grid-mat" />
    </div>
  )
}

/** The advisor is a sheet now; links to its former page open it over Home. */
function AdvisorRedirect() {
  const [params] = useSearchParams()
  return <Navigate to="/" replace state={{ advisor: advisorIntentFromParams(params) }} />
}

export default function App() {
  return (
    <AppErrorBoundary>
      <PageScrollReset />
      <DuplicateWearDialog />
      <Suspense fallback={<Fallback />}>
        <Routes>
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/register" element={<AuthPage mode="register" />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route element={<AppShell />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/outfits" element={<OutfitsPage />} />
            <Route path="/wardrobe" element={<WardrobePage />} />
            <Route path="/items/:id" element={<ItemDetailPage />} />
            <Route path="/canvas" element={<CanvasPage />} />
            <Route path="/calendar" element={<CalendarPage />} />
            <Route path="/stats" element={<StatsPage />} />
            <Route path="/buy-check" element={<BuyCheckPage />} />
            <Route path="/me" element={<MePage />} />
            <Route path="/styling" element={<StylingPage />} />
            <Route path="/assistant" element={<AdvisorRedirect />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </AppErrorBoundary>
  )
}
