import { useEffect, useState } from 'react'
import { closetDate } from '../lib/closetDate'
import { useMe } from './useMe'

export function useClosetDay() {
  const { data } = useMe()
  const zone = data?.profile?.timezone || data?.default_timezone
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const refresh = () => setNow(new Date())
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  return closetDate(zone, now)
}
