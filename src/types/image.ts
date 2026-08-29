import type { PaginatedData } from './common'

export interface ImageRecord {
  id: number
  image_name: string
  resolution: number | null
  capture_date: string | null
  satellite: string | null
  image_type: string | null
  region_code: string | null
  img_path: string | null
  bbox: number[] | null
  layer_name: string | null
  wms_url: string | null
  shp_path: string | null
  dbf_path: string | null
  prj_path: string | null
  upload_time: string | null
}

export interface ImageQuery {
  page: number
  pageSize: number
  keyword?: string
}

export interface ImagePage {
  items: ImageRecord[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

export interface ImageListData extends PaginatedData<ImageRecord> {
  page_size: number
  total_pages: number
}

export interface UploadInitPayload {
  file_hash: string
  file_name: string
  file_size: number
  chunk_size: number
  total_chunks: number
}

export interface UploadStatusParams {
  upload_id?: string
  file_hash?: string
}

export interface UploadStatusData {
  upload_id: string
  file_hash: string
  status: string
  uploaded_chunks: number[]
  total_chunks: number
}
