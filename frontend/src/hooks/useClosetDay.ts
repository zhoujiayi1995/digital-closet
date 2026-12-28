import { useEffect, useState } from 'react'
import { closetDate } from '../lib/closetDate'
import { useMe } from './useMe'

export function useClosetDay() {
  const { data } = useMe()
  const zone = data?.profile?.timezone || data?.default_timezone
  const [day, setDay] = useState(() => closetDate(zone))
  useEffect(() => {
    const refresh = () => setDay(closetDate(zone))
    refresh()
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [zone])
  return day
}
