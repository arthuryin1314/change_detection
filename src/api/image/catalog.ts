import { AxiosError } from 'axios'
import { heavyTaskHeaders } from '@/api/heavyTask/status'
import { IMAGE_CHUNK_TIMEOUT_MS, IMAGE_SAVE_TIMEOUT_MS } from '@/api/image/uploadTimeout'
import request from '@/utils/http/request'
import { useImageCatalogStore, type ImageCatalogChange } from '@/stores/imageCatalog'
import { useUsersStore } from '@/stores/users'
import { isRecord } from '@/utils/http/apiError'
import type {
  BeginImageUploadInput,
  ImageMetadataField,
  ImageMetadataSuggestion,
  ImagePage,
  ImageQuery,
  ImageRecord,
  ImageUploadSession,
} from '@/types/image/catalog'

export function queryImages(query: ImageQuery, options?: { silentError?: boolean; signal?: AbortSignal }): Promise<ImagePage> {
  return request.get<ImagePage>('/images', { params: query, ...options })
}

export function getImageMap(
  image: Pick<ImageRecord, 'id' | 'content_version'> & { layer_name: string },
  grid: { bbox: number[], width: number, height: number },
  signal: AbortSignal,
): Promise<Blob> {
  return request.get<Blob>(`/images/${image.id}/map`, {
    params: {
      layer_name: image.layer_name,
      ...(image.content_version == null ? {} : { content_version: image.content_version }),
      bbox: grid.bbox.join(','),
      width: grid.width,
      height: grid.height,
    },
    signal,
    responseType: 'blob',
    fileFormat: 'png',
    silentError: true,
    errorSource: 'map',
  })
}

function isMetadataSuggestion(item: unknown): item is ImageMetadataSuggestion {
  return isRecord(item)
    && typeof item.value === 'string' && typeof item.label === 'string'
    && (item.source === 'builtin' || item.source === 'personal' || item.source === 'division')
    && [item.version, item.provider, item.updated_at].every(value => value === null || typeof value === 'string')
}

export async function queryImageMetadataSuggestions(
  field: ImageMetadataField,
  q: string,
  signal: AbortSignal,
): Promise<ImageMetadataSuggestion[]> {
  const data = await request.get<unknown>('/images/suggestions', { params: { field, q }, signal, silentError: true })
  if (!isRecord(data) || !Array.isArray(data.items) || !data.items.every(isMetadataSuggestion)) {
    throw new AxiosError('暂时无法读取影像资料候选项。', AxiosError.ERR_BAD_RESPONSE)
  }
  return data.items
}

export function beginImageUpload(data: BeginImageUploadInput, signal?: AbortSignal): Promise<ImageUploadSession> {
  return request.post<ImageUploadSession>('/images/uploads', data, {
    signal,
    silentError: true,
    errorSource: 'upload',
  })
}

export function uploadImageChunk(
  uploadId: string,
  chunkIndex: number,
  chunk: Blob,
  signal?: AbortSignal,
  taskId?: string,
): Promise<ImageUploadSession> {
  const data = new FormData()
  data.append('chunk', chunk)
  return request.put<ImageUploadSession>(`/images/uploads/${uploadId}/chunks/${chunkIndex}`, data, {
    signal,
    headers: heavyTaskHeaders(taskId),
    timeout: IMAGE_CHUNK_TIMEOUT_MS,
    silentError: true,
    errorSource: 'upload',
  })
}

export function createImage(data: FormData, signal?: AbortSignal, taskId?: string): Promise<ImageRecord> {
  return notifyAfterWrite('created', () =>
    request.post<ImageRecord>('/images', data, {
      signal, headers: heavyTaskHeaders(taskId), timeout: IMAGE_SAVE_TIMEOUT_MS, silentError: true, errorSource: 'upload',
    }))
}

export function getImageDetails(
  imageId: number,
  expectedSha256?: string,
  options?: { silentError?: boolean; signal?: AbortSignal },
): Promise<ImageRecord> {
  if (expectedSha256 === undefined) {
    return request.get<ImageRecord>(`/images/${imageId}`, options)
  }
  return request.get<ImageRecord>(`/images/${imageId}`, {
    params: { expected_sha256: expectedSha256 },
    silentError: true,
    errorSource: 'image-preview',
    ...options,
  })
}

export function updateImage(imageId: number, data: FormData, signal?: AbortSignal, taskId?: string): Promise<ImageRecord> {
  return notifyAfterWrite(data.has('uploadId') ? 'replaced' : 'updated', () =>
    request.put<ImageRecord>(`/images/${imageId}`, data, {
      signal, headers: heavyTaskHeaders(taskId), timeout: IMAGE_SAVE_TIMEOUT_MS, silentError: true, errorSource: 'upload',
    }))
}

export function deleteImage(imageId: number): Promise<{ id: number }> {
  return notifyAfterWrite('deleted', () =>
    request.delete<{ id: number }>(`/images/delete/${imageId}`, { silentError: true }))
}

async function notifyAfterWrite<T extends { id: number }>(
  change: ImageCatalogChange,
  write: () => Promise<T>,
): Promise<T> {
  const users = useUsersStore()
  const session = users.sessionVersion
  const authenticated = Boolean(users.token)
  const result = await write()
  if (result === null || typeof result !== 'object' || !Number.isSafeInteger(result.id) || result.id < 1) {
    throw new AxiosError('暂时无法确认影像操作是否成功，请先在影像列表中核对，避免重复操作。', AxiosError.ERR_BAD_RESPONSE)
  }
  if (authenticated && session === users.sessionVersion) {
    useImageCatalogStore().notify(result.id, change)
  }
  return result
}
