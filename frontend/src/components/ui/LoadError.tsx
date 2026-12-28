export function LoadError({ label, retry }: { label: string; retry: () => void }) {
  return (
    <div role="alert" className="py-6 text-center space-y-3">
      <p className="text-body-sm text-danger">{label}加载失败，请稍后重试</p>
      <button type="button" className="btn-ghost" onClick={retry}>重新加载</button>
    </div>
  )
}
