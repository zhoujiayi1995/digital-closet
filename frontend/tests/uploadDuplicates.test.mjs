import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})

const { isVisualHashMatch, resolveDuplicateSelection, checkUploadDuplicates } =
  await vite.ssrLoadModule('/src/lib/uploadDuplicates.ts')
const { uploadInBatches } = await vite.ssrLoadModule('/src/lib/uploadBatches.ts')

after(async () => {
  await vite.close()
})

const BASE_HASH = 'v1:0f0f0f0f0f0f0f0f:aaaaaaaaaaaaaaaa:555555555555555555555555555'

test('isVisualHashMatch handles 64-bit Hamming distance, RGB grid and aspect ratio strictly', () => {
  // Identical
  assert.equal(isVisualHashMatch(BASE_HASH, BASE_HASH, { width: 600, height: 800 }, { width: 300, height: 400 }), true)

  // Small Hamming distance (2 bits in high 32-bit word — verifies BigInt 64-bit math)
  const nearHash = 'v1:3f0f0f0f0f0f0f0f:aaaaaaa8aaaaaaaa:555555555555555555555555556'
  assert.equal(isVisualHashMatch(BASE_HASH, nearHash, { width: 600, height: 800 }, { width: 600, height: 800 }), true)

  // High bit distance (5 bits > 4 in upper 32 bits) must be rejected
  const farHighHash = 'v1:fe0f0f0f0f0f0f0f:aaaaaaaaaaaaaaaa:555555555555555555555555555'
  assert.equal(isVisualHashMatch(BASE_HASH, farHighHash), false)

  // Pure white vs pure black (same dHash/pHash, different RGB grid) must be rejected
  const white = 'v1:0000000000000000:0000000000000000:fffffffffffffffffffffffffff'
  const black = 'v1:0000000000000000:0000000000000000:000000000000000000000000000'
  assert.equal(isVisualHashMatch(white, black), false)

  // Aspect ratio diff > 15% must be rejected
  assert.equal(isVisualHashMatch(BASE_HASH, BASE_HASH, { width: 600, height: 800 }, { width: 800, height: 600 }), false)
})

test('resolveDuplicateSelection skips duplicates by default and marks allowed ones', () => {
  const files = [{ name: 'a.jpg' }, { name: 'b.jpg' }, { name: 'c.jpg' }]
  const checks = [
    { index: 0, visual_hash: BASE_HASH, width: 100, height: 100, duplicate: null },
    {
      index: 1,
      visual_hash: BASE_HASH,
      width: 100,
      height: 100,
      duplicate: { duplicate_type: 'existing', match_type: 'exact' },
    },
    {
      index: 2,
      visual_hash: BASE_HASH,
      width: 100,
      height: 100,
      duplicate: { duplicate_type: 'within_batch', match_type: 'visual', duplicate_of_index: 0 },
    },
  ]

  assert.deepEqual(resolveDuplicateSelection(files, checks, new Set()), [
    { file: files[0] },
  ])
  assert.deepEqual(resolveDuplicateSelection(files, checks, new Set([2])), [
    { file: files[0] },
    { file: files[2], allowDuplicate: true },
  ])
})

test('checkUploadDuplicates catches cross-chunk within-batch duplicates and fails open on error', async () => {
  const files = Array.from({ length: 11 }, (_, i) => ({ name: `f${i}.jpg`, size: 100 }))
  const makeHash = (idx) => {
    const hex = idx.toString(16).padStart(16, '0')
    return `v1:${hex}:${hex}:${'5'.repeat(27)}`
  }
  const results = await checkUploadDuplicates(files, async (batch) => ({
    items: batch.map((f, idx) => {
      // f10 shares hash with f0 from the first chunk
      const global = Number(f.name.slice(1).split('.')[0])
      return {
        index: idx,
        visual_hash: makeHash(global === 10 ? 0 : global),
        width: 300,
        height: 400,
        duplicate: null,
      }
    }),
  }))

  assert.equal(results[10].duplicate?.duplicate_type, 'within_batch')
  assert.equal(results[10].duplicate?.duplicate_of_index, 0)

  const fallback = await checkUploadDuplicates(files.slice(0, 2), async () => {
    throw new Error('network down')
  })
  assert.equal(fallback.length, 2)
  assert.equal(fallback[0].duplicate, null)
  assert.equal(fallback[1].duplicate, null)
})

test('uploadInBatches routes 409 DUPLICATE_ITEM_IMAGE to duplicates without blocking neighbours', async () => {
  const entries = [{ name: 'a' }, { name: 'dup' }, { name: 'c' }]
  const dupError = Object.assign(new Error('dup'), {
    response: {
      status: 409,
      data: { error: { code: 'DUPLICATE_ITEM_IMAGE', message: '检测到重复图片' } },
    },
  })
  const out = await uploadInBatches(entries, {
    prepare: async (f) => f,
    send: async (batch) => {
      if (batch.some((f) => f.name === 'dup')) throw dupError
      return batch.map((f) => ({ id: f.name }))
    },
    isCurrent: () => true,
    onUploaded: () => {},
  })

  assert.equal(out.uploaded, 2)
  assert.deepEqual(out.failed, [])
  assert.deepEqual(out.duplicates.map((e) => e.name), ['dup'])
})

test('uploadInBatches never mixes allowDuplicate true and false in the same request', async () => {
  const entries = [
    { name: 'normal1', allowDuplicate: false },
    { name: 'forced', allowDuplicate: true },
    { name: 'normal2', allowDuplicate: false },
  ]
  const groups = []
  const out = await uploadInBatches(entries, {
    prepare: async (f) => f,
    send: async (batch) => {
      groups.push(batch.map((e) => ({ name: e.name, force: Boolean(e.allowDuplicate) })))
      return batch.map((e) => ({ id: e.name }))
    },
    isCurrent: () => true,
    onUploaded: () => {},
  })

  assert.equal(out.uploaded, 3)
  assert.deepEqual(groups, [
    [{ name: 'normal1', force: false }],
    [{ name: 'forced', force: true }],
    [{ name: 'normal2', force: false }],
  ])
})
