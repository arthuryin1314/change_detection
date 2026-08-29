import request from '@/utils/request'
import type {
  ImagePage,
  ImageQuery,
  ImageRecord,
  UploadInitPayload,
  UploadStatusData,
  UploadStatusParams,
} from '@/types/image'

export function queryImages(query: ImageQuery): Promise<ImagePage> {
  return request.get<ImagePage>('/images', { params: query })
}

export function upLoadImage(data: FormData): Promise<ImageRecord & { published: boolean }> {
  return request.post<ImageRecord & { published: boolean }>('/images/upload', data)
}

export function initImageChunkUpload(data: UploadInitPayload): Promise<{ upload_id: string }> {
  return request.post<{ upload_id: string }>('/images/upload/init', data, {
    silentError: true
  })
}

export function getImageChunkUploadStatus(params: UploadStatusParams): Promise<UploadStatusData> {
  return request.get<UploadStatusData>('/images/upload/status', {
    params,
    silentError: true
  })
}

export function uploadImageChunk(
  data: FormData,
): Promise<{ upload_id: string; chunk_index: number }> {
  return request.post<{ upload_id: string; chunk_index: number }>('/images/upload/chunk', data, {
    silentError: true,
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  })
}

export function completeImageChunkUpload(
  data: FormData,
): Promise<ImageRecord & { published: boolean }> {
  return request.post<ImageRecord & { published: boolean }>('/images/upload/complete', data, {
    silentError: true
  })
}

export function getImageDetails(imageId: number): Promise<ImageRecord> {
  return request.get<ImageRecord>(`/images/${imageId}`)
}

export function updateImage(imageId: number, data: FormData): Promise<ImageRecord> {
  return request.put<ImageRecord>(`/images/update/${imageId}`, data, {
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  })
}

export function deleteImage(imageId: number): Promise<{ id: number }> {
  return request.delete<{ id: number }>(`/images/delete/${imageId}`)
}
