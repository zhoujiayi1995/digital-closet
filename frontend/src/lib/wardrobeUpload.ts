import { itemsApi } from '../api'
import { currentSession, queryClient } from '../api/client'
import { useAiJobStore } from '../stores/aiJobStore'
import { useUploadStore } from '../stores/uploadStore'
import { compressImage } from './image'
import { uploadInBatches } from './uploadBatches'

export async function uploadToWardrobe(files: File[], allowCloud: boolean) {
  const store = useUploadStore.getState()
  if (!files.length || store.active) return
  const isCurrent = currentSession()
  store.patch({
    active: true,
    total: files.length,
    done: 0,
    cloud: allowCloud,
    failed: [],
    quotaBlocked: [],
    message: '',
  })
  const outcome = await uploadInBatches(files, {
    prepare: (file) => compressImage(file),
    send: async (batch) => (await itemsApi.upload(batch, allowCloud)).items || [],
    isCurrent,
    onUploaded: (items, done) => {
      useUploadStore.getState().patch({ done })
      useAiJobStore.getState().trackJobs(
        items
          .filter((i) => Boolean(i.job_id))
          .map((i) => ({
            id: i.job_id!,
            optimistic: {
              job_type: 'segmentation',
              status: 'queued',
              progress: 8,
              target_type: 'item',
              target_id: i.id,
              queue_position: i.queue_position ?? 0,
              estimated_wait_seconds: i.estimated_wait_seconds ?? 12,
            },
          })),
      )
      void queryClient.invalidateQueries({ queryKey: ['items'] })
      void queryClient.invalidateQueries({ queryKey: ['item-facets'] })
      void queryClient.invalidateQueries({ queryKey: ['stats'] })
    },
  })
  // The store was already reset for the next account.
  if (!isCurrent()) return
  useUploadStore.getState().patch({
    active: false,
    failed: outcome.failed,
    quotaBlocked: outcome.quotaBlocked,
    message: outcome.message,
  })
}
