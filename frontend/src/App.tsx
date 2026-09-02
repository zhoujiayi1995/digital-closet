import { lazy, Suspense } from 'react'
import { Route, Routes } from 'react-router-dom'
import AppShell from './components/layout/AppShell'
import AuthPage from './pages/Auth/AuthPage'

const HomePage = lazy(() => import('./pages/Home/HomePage'))
const WardrobePage = lazy(() => import('./pages/Wardrobe/WardrobePage'))
const ItemDetailPage = lazy(() => import('./pages/ItemDetail/ItemDetailPage'))
const CanvasPage = lazy(() => import('./pages/Canvas/CanvasPage'))
const CalendarPage = lazy(() => import('./pages/Calendar/CalendarPage'))
const StatsPage = lazy(() => import('./pages/Stats/StatsPage'))
const MePage = lazy(() => import('./pages/Settings/MePage'))
const StylingPage = lazy(() => import('./pages/Styling/StylingPage'))

function Fallback() {
  return <div className="min-h-svh bg-base" />
}

export default function App() {
  return (
    <Suspense fallback={<Fallback />}>
      <Routes>
        <Route path="/login" element={<AuthPage mode="login" />} />
        <Route path="/register" element={<AuthPage mode="register" />} />
        <Route element={<AppShell />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/wardrobe" element={<WardrobePage />} />
          <Route path="/items/:id" element={<ItemDetailPage />} />
          <Route path="/canvas" element={<CanvasPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/stats" element={<StatsPage />} />
          <Route path="/me" element={<MePage />} />
          <Route path="/styling" element={<StylingPage />} />
        </Route>
      </Routes>
    </Suspense>
  )
}
