import request from '@/utils/request'
import type { ApiResponse, PaginationParams } from '@/types/common'
import type {
  ImageListData,
  ImageRecord,
  UploadInitPayload,
  UploadStatusData,
  UploadStatusParams,
} from '@/types/image'

export function upLoadImage(data: FormData) {
  return request<ApiResponse<ImageRecord & { published: boolean }>>({
    url: '/images/upload',
    method: 'post',
    data
  })
}

export function initImageChunkUpload(data: UploadInitPayload) {
  return request<ApiResponse<{ upload_id: string }>>({
    url: '/images/upload/init',
    method: 'post',
    data,
    silentError: true
  })
}

export function getImageChunkUploadStatus(params: UploadStatusParams) {
  return request<ApiResponse<UploadStatusData>>({
    url: '/images/upload/status',
    method: 'get',
    params,
    silentError: true
  })
}

export function uploadImageChunk(data: FormData) {
  return request<ApiResponse<{ upload_id: string; chunk_index: number }>>({
    url: '/images/upload/chunk',
    method: 'post',
    data,
    silentError: true,
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  })
}

export function completeImageChunkUpload(data: FormData) {
  return request<ApiResponse<ImageRecord & { published: boolean }>>({
    url: '/images/upload/complete',
    method: 'post',
    data,
    silentError: true
  })
}

export function getImageList(params?: PaginationParams) {
  return request<ApiResponse<ImageListData>>({
    url: '/images/list',
    method: 'get',
    params
  })
}

export function getImageDetails(imageId: number) {
  return request<ApiResponse<ImageRecord>>({
    url: `/images/${imageId}`,
    method: 'get'
  })
}

export function updateImage(imageId: number, data: FormData) {
  return request<ApiResponse<ImageRecord>>({
    url: `/images/update/${imageId}`,
    method: 'put',
    data,
    headers: {
      'Content-Type': 'multipart/form-data'
    }
  })
}

export function deleteImage(imageId: number) {
  return request<ApiResponse<{ id: number }>>({
    url: `/images/delete/${imageId}`,
    method: 'delete'
  })
}

export function getImageByName(imageName: string, params: PaginationParams = {}) {
  return request<ApiResponse<ImageRecord[]>>({
    url: '/images/search',
    method: 'get',
    params: {
      q: imageName,
      ...params
    }
  })
}
