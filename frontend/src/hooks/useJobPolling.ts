import { pollInterval } from '../lib/jobPolling'
import { useQuery } from '@tanstack/react-query'
import { jobsApi } from '../api'

export function useJobPolling(ids: string[], enabled = true) {
  return useQuery({
    queryKey: ['jobs', ids],
    queryFn: () => jobsApi.list(ids),
    enabled: enabled && ids.length > 0,
    refetchInterval: (query) => {
      const jobs = query.state.data?.jobs || []
      const pending = jobs.some((j: { status: string }) => j.status === 'queued' || j.status === 'processing')
      return pollInterval(query, pending ? ids.join(',') : '', 2000)
    },
  })
}
