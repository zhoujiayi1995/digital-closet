import { itemsApi } from '../api'
import { currentSession, queryClient } from '../api/client'
import { useAiJobStore } from '../stores/aiJobStore'
import { useUploadStore } from '../stores/uploadStore'
import { compressImage } from './image'
import { uploadInBatches, type UploadEntry } from './uploadBatches'

export async function uploadToWardrobe(items: (File | UploadEntry)[], allowCloud: boolean) {
  const store = useUploadStore.getState()
  if (!items.length || store.active) return
  const entries: UploadEntry[] = items.map((item) => (item instanceof File ? { file: item } : item))
  const isCurrent = currentSession()
  store.patch({
    active: true,
    total: entries.length,
    done: 0,
    cloud: allowCloud,
    failed: [],
    quotaBlocked: [],
    duplicates: [],
    message: '',
  })
  const outcome = await uploadInBatches<UploadEntry>(entries, {
    prepare: async (entry) => ({
      ...entry,
      file: await compressImage(entry.file),
    }),
    send: async (batch) => {
      const files = batch.map((e) => e.file)
      const categoryIds = batch.every((e) => typeof e.categoryId === 'number')
        ? batch.map((e) => e.categoryId!)
        : undefined
      const names = batch.some((e) => Boolean(e.name?.trim()))
        ? batch.map((e) => e.name?.trim() || '')
        : undefined
      const force = batch.every((e) => Boolean(e.allowDuplicate))
      return (await itemsApi.upload(files, allowCloud, categoryIds, names, force)).items || []
    },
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
    duplicates: outcome.duplicates,
    message: outcome.message,
  })
}
