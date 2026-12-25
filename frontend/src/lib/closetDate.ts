// Compare ISO calendar dates in the profile timezone, including when travelling.
export function closetDate(zone?: string | null, now = new Date()) {
  try {
    return new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone || 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(now)
  } catch {
    return new Date(now.getTime() + 8 * 3600000).toISOString().slice(0, 10)
  }
}

export function wearForDate(day: string, today: string) {
  return { worn_date: day, log_type: day > today ? 'planned' : 'actual' } as const
}
