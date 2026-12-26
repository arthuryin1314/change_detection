import type { HeavyTaskStatus } from '@/types/heavyTask/status'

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

export interface ImageMetadata {
  imageName: string
  resolution: string | number
  captureDate: string | Date
  satellite: string
  imageType: string
  regionCode: string
}

export interface CreateImageInput extends ImageMetadata {
  imageFile: File
  boundaryFiles: [File, File, File]
}

export interface EditImageInput extends ImageMetadata {
  imageFile?: File
  boundaryFiles?: [File, File, File]
}

export interface ImageUploadProgress {
  phase: 'hashing' | 'uploading' | 'saving'
  taskStatus?: HeavyTaskStatus
  percentage: number
  uploadedChunks: number
  totalChunks: number
}

export interface BeginImageUploadInput {
  fileName: string
  fileSize: number
  chunkSize: number
  totalChunks: number
  fileHash: string
}

export interface ImageUploadSession {
  uploadId: string
  uploadedChunks: number[]
  totalChunks: number
}
