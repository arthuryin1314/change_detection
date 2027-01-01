import { AxiosError, isAxiosError } from 'axios'
import { heavyTaskHeaders } from '@/api/heavyTask/status'
import { IMAGE_SAVE_TIMEOUT_MS } from '@/api/image/uploadTimeout'
import request from '@/utils/http/request'
import { useImageCatalogStore, type ImageCatalogChange } from '@/stores/imageCatalog'
import { useUsersStore } from '@/stores/users'
import { isRecord, readApiErrorEnvelope } from '@/utils/http/apiError'
import { isBinaryChangeTaskId } from '@/utils/change/binaryTaskId'
import { isImageContentVersion } from '@/utils/image/selection'
import type {
  ImageMetadataField,
  ImageMetadataSuggestion,
  ImageMutationPreview,
  ImagePage,
  ImageQuery,
  ImageRecord,
  ImageReference,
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

function isImageReference(value: unknown): value is ImageReference {
  return isRecord(value) && typeof value.business_id === 'string' && value.business_id.length > 0
    && (value.kind === 'identification'
      || value.kind === 'classification_change' && /^[1-9]\d*$/u.test(value.business_id)
      || value.kind === 'binary_change' && isBinaryChangeTaskId(value.business_id))
    && (value.task_id === null || typeof value.task_id === 'number' && Number.isSafeInteger(value.task_id) && value.task_id > 0)
    && typeof value.status === 'string' && typeof value.history_available === 'boolean'
}

function readImageMutationPreview(value: unknown, imageId: number): ImageMutationPreview {
  if (!isRecord(value) || value.image_id !== imageId
    || !isImageContentVersion(value.image_version)
    || !Array.isArray(value.references) || !value.references.every(isImageReference)) {
    throw new AxiosError('暂时无法核对原图的使用情况，请稍后重试。', AxiosError.ERR_BAD_RESPONSE)
  }
  return { image_id: imageId, image_version: value.image_version, references: value.references }
}

export async function getImageMutationPreview(imageId: number, signal: AbortSignal): Promise<ImageMutationPreview> {
  const data = await request.get<unknown>(`/images/${imageId}/mutation-preview`, { signal, silentError: true })
  return readImageMutationPreview(data, imageId)
}

export function readImageMutationConflict(error: unknown, imageId: number): {
  code: 'IMAGE_REFERENCED' | 'IMAGE_VERSION_CHANGED'
  preview: ImageMutationPreview
} | undefined {
  if (!isAxiosError(error) || error.response?.status !== 409) return
  const data = readApiErrorEnvelope(error.response.data)?.data
  const code = data?.error_code
  if (code !== 'IMAGE_REFERENCED' && code !== 'IMAGE_VERSION_CHANGED') return
  try {
    return { code, preview: readImageMutationPreview(data, imageId) }
  } catch {
    // The caller still handles the original 409 as a rejected write.
    return undefined
  }
}

export function deleteImage(imageId: number, imageVersion: string, signal?: AbortSignal): Promise<{ id: number }> {
  return notifyAfterWrite('deleted', () =>
    request.delete<{ id: number }>(`/images/delete/${imageId}`, {
      params: { image_version: imageVersion }, signal, silentError: true,
    }))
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
