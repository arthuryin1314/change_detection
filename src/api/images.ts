import request from '@/utils/request'
import type { ApiResponse } from '@/types/common'
import type {
  ImageListData,
  ImagePage,
  ImageQuery,
  ImageRecord,
  UploadInitPayload,
  UploadStatusData,
  UploadStatusParams,
} from '@/types/image'

function paginateImages(items: ImageRecord[], query: ImageQuery): ImagePage {
  const start = (query.page - 1) * query.pageSize
  return {
    items: items.slice(start, start + query.pageSize),
    total: items.length,
    page: query.page,
    pageSize: query.pageSize,
    totalPages: Math.ceil(items.length / query.pageSize)
  }
}

export async function queryImages(query: ImageQuery): Promise<ImagePage> {
  const keyword = query.keyword?.trim()
  if (keyword) {
    const response = await request<ApiResponse<ImageRecord[]>>({
      url: '/images/search',
      method: 'get',
      params: { q: keyword }
    })
    return paginateImages(response.data.data, query)
  }

  const response = await request<ApiResponse<ImageListData> | ImageRecord[]>({
    url: '/images/list',
    method: 'get',
    params: { page: query.page, pageSize: query.pageSize }
  })
  if (Array.isArray(response.data)) {
    return paginateImages(response.data, query)
  }
  const page = response.data.data
  const total = Number.isFinite(page.total) && page.total >= 0 ? page.total : page.items.length
  const pageNumber = Number.isInteger(page.page) && page.page >= 1 ? page.page : query.page
  const pageSize = Number.isInteger(page.page_size) && page.page_size >= 1
    ? page.page_size
    : query.pageSize
  const totalPages = Number.isInteger(page.total_pages) && page.total_pages >= 0
    ? page.total_pages
    : Math.ceil(total / pageSize)

  return {
    items: page.items,
    total,
    page: pageNumber,
    pageSize,
    totalPages
  }
}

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

export async function getImageDetails(imageId: number): Promise<ImageRecord> {
  const response = await request<ApiResponse<ImageRecord> | ImageRecord>({
    url: `/images/${imageId}`,
    method: 'get'
  })
  return 'data' in response.data ? response.data.data : response.data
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
