export function extractApiError(err: unknown, fallback: string): string {
  const data = (err as { response?: { data?: { error?: { message?: string } } } })?.response?.data
  return data?.error?.message || fallback
}
