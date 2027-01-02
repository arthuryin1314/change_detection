import { AxiosError } from 'axios'
import { heavyTaskHeaders } from '@/api/heavyTask/status'
import { IMAGE_CHUNK_TIMEOUT_MS } from '@/api/image/uploadTimeout'
import type { BeginImageUploadInput, ImageUploadSession } from '@/types/image/uploads'
import { getRequestError, isRecord } from '@/utils/http/apiError'
import request from '@/utils/http/request'

const uploadStatuses = [
  'uploading', 'paused', 'awaiting_confirmation', 'processing', 'saved', 'cancelled', 'expired',
] as const satisfies readonly ImageUploadSession['status'][]

function isUploadStatus(value: unknown): value is ImageUploadSession['status'] {
  return uploadStatuses.some(status => status === value)
}

function parseUploadSession(data: unknown, upload: BeginImageUploadInput): ImageUploadSession {
  const target = upload.purpose === 'replace' ? upload.targetImageId : null
  if (isRecord(data)
      && data.uploadId === upload.uploadId && data.purpose === upload.purpose && data.targetImageId === target
      && data.totalChunks === upload.totalChunks && data.fileSize === upload.fileSize
      && typeof data.uploadedBytes === 'number' && Number.isSafeInteger(data.uploadedBytes)
      && data.uploadedBytes >= 0 && data.uploadedBytes <= upload.fileSize
      && (data.expiresAt === null || (typeof data.expiresAt === 'string'
        && /(?:Z|\+00:00)$/u.test(data.expiresAt) && Number.isFinite(Date.parse(data.expiresAt))))
      && Array.isArray(data.uploadedChunks)
      && data.uploadedChunks.every((index: unknown) => typeof index === 'number'
        && Number.isSafeInteger(index) && index >= 0 && index < upload.totalChunks)
      && isUploadStatus(data.status)
      && (data.status === 'saved'
        ? typeof data.resultImageId === 'number' && Number.isSafeInteger(data.resultImageId) && data.resultImageId > 0
          && (target === null || data.resultImageId === target)
          && typeof data.resultContentVersion === 'string' && data.resultContentVersion.length > 0
          && (data.resultState === 'current' || data.resultState === 'replaced' || data.resultState === 'deleted')
        : data.resultImageId === null && data.resultContentVersion === null)) {
    return data as unknown as ImageUploadSession
  }
  throw new AxiosError('暂时无法确认本次上传的状态，请稍后再查。', AxiosError.ERR_BAD_RESPONSE)
}

export async function beginImageUpload(data: BeginImageUploadInput, signal?: AbortSignal): Promise<ImageUploadSession> {
  const result = await request.post<unknown>('/images/uploads', data, {
    signal,
    silentError: true,
    errorSource: 'upload',
  })
  return parseUploadSession(result, data)
}

export async function getImageUpload(upload: BeginImageUploadInput, signal?: AbortSignal): Promise<ImageUploadSession | null> {
  try {
    const result = await request.get<unknown>(`/images/uploads/${upload.uploadId}`, { signal, silentError: true, errorSource: 'upload' })
    return parseUploadSession(result, upload)
  } catch (error) {
    // 本机编号可能已保存，而首次创建请求尚未到达服务器。
    if (getRequestError(error).status === 404) return null
    throw error
  }
}

export async function cancelImageUpload(upload: BeginImageUploadInput, signal: AbortSignal): Promise<ImageUploadSession> {
  const result = await request.delete<unknown>(`/images/uploads/${upload.uploadId}`, { signal, silentError: true, errorSource: 'upload' })
  return parseUploadSession(result, upload)
}

export async function checkLinkedImageUpload(
  uploadId: string, action: 'check' | 'cancel', signal: AbortSignal,
): Promise<ImageUploadSession['status']> {
  const url = `/images/uploads/${uploadId}`
  const options = { signal, silentError: true, errorSource: 'upload' as const }
  const result = await (action === 'check' ? request.get<unknown>(url, options) : request.delete<unknown>(url, options))
  if (!isRecord(result) || result.uploadId !== uploadId || !isUploadStatus(result.status)) {
    throw new AxiosError('暂时无法确认本次上传的状态，请稍后再查。', AxiosError.ERR_BAD_RESPONSE)
  }
  return result.status
}

export async function setImageUploadPaused(
  upload: BeginImageUploadInput, paused: boolean, signal?: AbortSignal,
): Promise<ImageUploadSession> {
  const action = paused ? 'pause' : 'resume'
  const result = await request.post<unknown>(`/images/uploads/${upload.uploadId}/${action}`, undefined, {
    signal, silentError: true, errorSource: 'upload',
  })
  return parseUploadSession(result, upload)
}

export async function uploadImageChunk(
  upload: BeginImageUploadInput,
  chunkIndex: number,
  chunk: Blob,
  signal?: AbortSignal,
  taskId?: string,
): Promise<ImageUploadSession> {
  const data = new FormData()
  data.append('chunk', chunk)
  const result = await request.put<unknown>(`/images/uploads/${upload.uploadId}/chunks/${chunkIndex}`, data, {
    signal,
    headers: heavyTaskHeaders(taskId),
    timeout: IMAGE_CHUNK_TIMEOUT_MS,
    silentError: true,
    errorSource: 'upload',
  })
  const session = parseUploadSession(result, upload)
  if (session.status !== 'expired' && !session.uploadedChunks.includes(chunkIndex)) {
    throw new AxiosError('暂时无法确认这个分片已收到，请查看本次上传状态。', AxiosError.ERR_BAD_RESPONSE)
  }
  return session
}
