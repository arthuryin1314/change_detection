import request from '@/utils/http/request'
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

export function beginImageUpload(data: BeginImageUploadInput): Promise<ImageUploadSession> {
  return request.post<ImageUploadSession>('/images/uploads', data, {
    silentError: true
  })
}

export function uploadImageChunk(
  uploadId: string,
  chunkIndex: number,
  chunk: Blob,
): Promise<ImageUploadSession> {
  const data = new FormData()
  data.append('chunk', chunk)
  return request.put<ImageUploadSession>(`/images/uploads/${uploadId}/chunks/${chunkIndex}`, data, {
    silentError: true
  })
}

export function createImage(data: FormData): Promise<ImageRecord> {
  return request.post<ImageRecord>('/images', data, { timeout: 300000 })
}

export function getImageDetails(
  imageId: number,
  expectedSha256?: string,
): Promise<ImageRecord> {
  if (expectedSha256 === undefined) {
    return request.get<ImageRecord>(`/images/${imageId}`)
  }
  return request.get<ImageRecord>(`/images/${imageId}`, {
    params: { expected_sha256: expectedSha256 },
    silentError: true,
  })
}

export function updateImage(imageId: number, data: FormData): Promise<ImageRecord> {
  return request.put<ImageRecord>(`/images/${imageId}`, data, { timeout: 300000 })
}

export function deleteImage(imageId: number): Promise<{ id: number }> {
  return request.delete<{ id: number }>(`/images/delete/${imageId}`)
}
