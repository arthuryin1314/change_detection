import { trackHeavyTask } from '@/api/heavyTask/status'
import { getImageUpload, uploadImageChunk } from '@/api/image/uploads'
import type { BeginImageUploadInput, ImageUploadProgress, ImageUploadSession } from '@/types/image/uploads'
import { getRequestError } from '@/utils/http/apiError'

const CHUNK_CONCURRENCY = 3
const CHUNK_RETRIES = 2

export type ImageUploadTransferOptions = {
  onProgress?: (progress: ImageUploadProgress) => void
  onReceipt?: (receipt: ImageUploadSession) => void
  signal?: AbortSignal
}

async function uploadChunkWithRetry(
  upload: BeginImageUploadInput, index: number, chunk: Blob, taskId: string, signal?: AbortSignal,
): Promise<ImageUploadSession> {
  for (let attempt = 0; ; attempt += 1) {
    signal?.throwIfAborted()
    try {
      return await uploadImageChunk(upload, index, chunk, signal, taskId)
    } catch (error) {
      const { kind } = getRequestError(error, '', 'upload')
      if (!['network', 'timeout', 'gateway'].includes(kind)) throw error
      signal?.throwIfAborted()
      const current = await getImageUpload(upload, signal).catch(() => { throw error })
      if (current !== null && (current.status !== 'uploading' || current.uploadedChunks.includes(index))) return current
      if (current === null || attempt === CHUNK_RETRIES) throw error
    }
  }
}

export async function uploadMissingImageChunks(
  file: File,
  session: ImageUploadSession,
  upload: BeginImageUploadInput,
  { onProgress, onReceipt, signal }: ImageUploadTransferOptions,
): Promise<ImageUploadSession> {
  signal?.throwIfAborted()
  const uploaded = new Set(session.uploadedChunks)
  const pending = Array.from({ length: session.totalChunks }, (_, index) => index)
    .filter(index => !uploaded.has(index))
  let confirmed = session
  let next = 0
  let closed = false
  let failed = false
  let failure: unknown

  onProgress?.({ phase: 'uploading' })
  async function worker(taskId: string): Promise<void> {
    while (!closed && !failed && next < pending.length) {
      const index = pending[next]
      next += 1
      if (confirmed.uploadedChunks.includes(index)) continue
      const start = index * upload.chunkSize
      try {
        const chunk = file.slice(start, Math.min(start + upload.chunkSize, file.size))
        const result = await uploadChunkWithRetry(upload, index, chunk, taskId, signal)
        signal?.throwIfAborted()
        if (closed) return
        if (result.status !== 'uploading' && result.status !== 'awaiting_confirmation') {
          confirmed = result
          closed = true
          return
        }
        // Each response covers all confirmed parts at that point. Concurrent responses may arrive out of order.
        if (result.uploadedBytes > confirmed.uploadedBytes) {
          confirmed = result
          onReceipt?.(result)
        }
      } catch (error) {
        if (!closed && !failed) {
          failed = true
          failure = error
        }
      }
    }
  }

  if (pending.length > 0) {
    await trackHeavyTask(
      taskId => Promise.all(Array.from({ length: Math.min(CHUNK_CONCURRENCY, pending.length) }, () => worker(taskId))),
      onProgress && (taskStatus => onProgress({ phase: 'uploading', taskStatus })),
      signal,
    )
  }
  if (failed) throw failure
  return confirmed
}
