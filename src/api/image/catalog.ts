import request from '@/utils/http/request'
import { useImageCatalogStore, type ImageCatalogChange } from '@/stores/imageCatalog'
import { useUsersStore } from '@/stores/users'
import type {
  BeginImageUploadInput,
  ImagePage,
  ImageQuery,
  ImageRecord,
  ImageUploadSession,
} from '@/types/image/catalog'

export function queryImages(query: ImageQuery): Promise<ImagePage> {
  return request.get<ImagePage>('/images', { params: query })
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
): Promise<ImageUploadSession> {
  const data = new FormData()
  data.append('chunk', chunk)
  return request.put<ImageUploadSession>(`/images/uploads/${uploadId}/chunks/${chunkIndex}`, data, {
    signal,
    silentError: true,
    errorSource: 'upload',
  })
}

export function createImage(data: FormData, signal?: AbortSignal): Promise<ImageRecord> {
  return notifyAfterWrite('created', () =>
    request.post<ImageRecord>('/images', data, { signal, timeout: 300000, silentError: true, errorSource: 'upload' }))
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
    ...options,
  })
}

export function updateImage(imageId: number, data: FormData, signal?: AbortSignal): Promise<ImageRecord> {
  return notifyAfterWrite('updated', () =>
    request.put<ImageRecord>(`/images/${imageId}`, data, { signal, timeout: 300000, silentError: true, errorSource: 'upload' }))
}

export function deleteImage(imageId: number): Promise<{ id: number }> {
  return notifyAfterWrite('deleted', () =>
    request.delete<{ id: number }>(`/images/delete/${imageId}`))
}

async function notifyAfterWrite<T extends { id: number }>(
  change: ImageCatalogChange,
  write: () => Promise<T>,
): Promise<T> {
  const users = useUsersStore()
  const session = users.sessionVersion
  const authenticated = Boolean(users.token)
  const result = await write()
  if (authenticated && session === users.sessionVersion) {
    useImageCatalogStore().notify(result.id, change)
  }
  return result
}
