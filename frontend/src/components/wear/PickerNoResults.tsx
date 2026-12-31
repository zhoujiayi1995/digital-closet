export function PickerNoResults({
  setSearch,
  setSlot,
  setOnlySuitable,
}: {
  setSearch: (value: string) => void
  setSlot: (value: string) => void
  setOnlySuitable: (value: boolean) => void
}) {
  function clearFilters() {
    setSearch('')
    setSlot('')
    setOnlySuitable(false)
  }

  return (
    <div className="py-8 text-center space-y-2">
      <p className="text-caption text-fg-secondary">没有符合条件的单品</p>
      <button
        type="button"
        className="btn-ghost min-h-[32px] px-3 text-caption"
        onClick={clearFilters}
      >
        清空筛选
      </button>
    </div>
  )
}
