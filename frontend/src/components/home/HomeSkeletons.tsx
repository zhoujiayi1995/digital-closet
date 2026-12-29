import { format } from 'date-fns'
import { zhCN } from 'date-fns/locale'
import { closetDate } from '../../lib/closetDate'
import { WeatherCard } from '../weather/WeatherCard'

/**
 * Geometry-matched sticker-card skeleton for TodayPickCard.
 * Shared across HomePage (while wear-suggestions loads) and TodayPickCard
 * (while styling/today loads) so the placeholder never flickers between shapes.
 */
export function TodayPickSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="正在加载今日推荐"
      className="sticker-card home-shimmer p-3.5 space-y-3"
    >
      <div className="flex items-center justify-between gap-2" aria-hidden="true">
        <div className="flex items-center gap-2">
          <span className="inline-block w-[78px] h-[23px] rounded-[6px] -rotate-2 skeleton-bone-accent" />
          <span className="inline-block w-[36px] h-[22px] rounded-md border border-line skeleton-bone" />
        </div>
        <span className="inline-block w-[66px] h-[34px] rounded-md border-[1.5px] border-line skeleton-bone" />
      </div>

      <div className="flex gap-3.5" aria-hidden="true">
        <div className="w-[46%] shrink-0 self-start aspect-[3/4] rounded-lg border border-line-hard collage-stage-skeleton" />
        <div className="min-w-0 flex-1 space-y-2.5 pt-0.5">
          <div className="space-y-1.5">
            <div className="skeleton-bone h-[16px] w-[92%]" />
            <div className="skeleton-bone h-[16px] w-[68%]" />
          </div>
          <div className="space-y-2 pt-1">
            <div className="skeleton-bone h-[13px] w-[80%]" />
            <div className="skeleton-bone h-[13px] w-[62%]" />
            <div className="skeleton-bone h-[13px] w-[74%]" />
            <div className="skeleton-bone h-[13px] w-[52%]" />
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2" aria-hidden="true">
        <div className="min-h-[44px] w-[86px] skeleton-btn-ghost shrink-0" />
        <div className="min-h-[44px] w-[74px] skeleton-btn-ghost shrink-0" />
        <div className="min-h-[44px] flex-1 skeleton-btn-primary" />
      </div>
    </div>
  )
}

/** Geometry-matched skeleton for StarterGuide during onboarding facets/stats loading. */
export function StarterGuideSkeleton() {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="正在加载衣橱入门引导"
      className="sticker-card home-shimmer p-4 space-y-4"
    >
      <div className="flex items-center justify-between gap-2" aria-hidden="true">
        <div className="skeleton-bone h-[16px] w-[92px]" />
        <div className="skeleton-bone h-[16px] w-[56px]" />
      </div>
      <div className="grid grid-cols-4 gap-2" aria-hidden="true">
        {[0, 1, 2, 3].map((step) => (
          <div key={step} className="space-y-1.5">
            <div className={`h-1.5 rounded-full ${step === 0 ? 'bg-accent-weak border border-line' : 'skeleton-bone'}`} />
            <div className="skeleton-bone h-[14px] w-10" />
          </div>
        ))}
      </div>
      <div className="space-y-2 pt-1" aria-hidden="true">
        <div className="skeleton-bone h-[22px] w-[66%]" />
        <div className="skeleton-bone h-[15px] w-[92%]" />
        <div className="skeleton-bone h-[15px] w-[60%]" />
      </div>
      <div className="h-[46px] w-full skeleton-btn-primary" aria-hidden="true" />
    </div>
  )
}

/** Horizontal lookbook card skeleton shown only when the user already has saved outfits. */
export function SavedOutfitsShelfSkeleton({ count = 3 }: { count?: number }) {
  const safeCount = Math.max(1, Math.min(3, Math.trunc(count)))
  return (
    <>
      <h3 className="display-title text-h3 pt-1">存过的搭配</h3>
      <div
        role="status"
        aria-busy="true"
        aria-label="正在加载存过的搭配"
        className="flex gap-3 overflow-hidden pb-1 -mx-4 px-4"
      >
        {Array.from({ length: safeCount }).map((_, idx) => (
          <div
            key={idx}
            aria-hidden="true"
            data-tone="ink"
            className="w-[152px] shrink-0 sticker-card card-flat home-shimmer overflow-hidden flex flex-col"
          >
            <div className="p-2 pb-0">
              <div className="aspect-[3/4] rounded-sm border border-line collage-stage-skeleton" />
            </div>
            <div className="p-2.5 flex flex-col gap-2">
              <div className="skeleton-bone h-[18px] w-[72%]" />
              <div className="skeleton-btn-ghost h-[36px] w-full" />
            </div>
          </div>
        ))}
      </div>
    </>
  )
}

/**
 * Cold-start bootstrap skeleton rendered by AppShell while /me resolves on "/".
 * Aligns header, real client date sticker, WeatherCard surface, ticker height,
 * and TodayPickSkeleton so the handoff into HomePage happens with minimal shift.
 */
export function HomeBootstrapSkeleton() {
  const today = closetDate()
  return (
    <main
      aria-busy="true"
      aria-label="正在加载今日页面"
      className="relative pt-[env(safe-area-inset-top)] pb-[calc(112px+env(safe-area-inset-bottom))]"
    >
      <div className="pt-5 space-y-5">
        <div className="px-4 space-y-3">
          <header className="flex items-center justify-between gap-2">
            <div className="skeleton-bone home-shimmer h-[30px] w-40 rounded-md" aria-hidden="true" />
            <span className="sticker-badge sticker-badge-dark shrink-0">
              {format(new Date(`${today}T12:00:00`), 'MM.dd EEE', { locale: zhCN })}
            </span>
          </header>

          <WeatherCard
            expandable
            hasCity
            isLoading
            isError={false}
            onRetry={() => {}}
          />
        </div>

        <div
          className="h-[31px] border-y-2 border-line bg-sunken home-shimmer"
          aria-hidden="true"
        />

        <div className="px-4 space-y-5">
          <section className="space-y-3.5">
            <div className="skeleton-bone home-shimmer h-[24px] w-28 rounded-md" aria-hidden="true" />
            <TodayPickSkeleton />
            <div className="grid grid-cols-2 gap-3" aria-hidden="true">
              <div className="min-h-[48px] skeleton-btn-ghost bg-elevated home-shimmer" />
              <div className="min-h-[48px] skeleton-btn-ghost bg-elevated home-shimmer" />
            </div>
          </section>
        </div>
      </div>
    </main>
  )
}
