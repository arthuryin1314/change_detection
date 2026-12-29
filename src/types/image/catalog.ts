import type { HeavyTaskStatus } from '@/types/heavyTask/status'

export interface ImageRecord {
  id: number
  image_name: string
  resolution: number | null
  resolution_x?: string | number | null
  resolution_y?: string | number | null
  content_version?: string | null
  capture_date: string | null
  satellite: string | null
  image_type: string | null
  region_code: string | null
  region_name: string | null
  img_path: string | null
  bbox: number[] | null
  layer_name: string | null
  wms_url: string | null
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
  resolutionX: string
  resolutionY: string
  captureDate: string | Date
  satellite: string
  imageType: string
  regionCode: string
}

export interface CreateImageInput extends ImageMetadata {
  imageFile: File
  regionVersion?: string
}

export interface EditImageInput extends Omit<ImageMetadata, 'regionCode'> {
  imageFile?: File
  regionCode?: string
  regionVersion?: string
}

export type ImageMetadataField = 'satellite' | 'imageType' | 'regionCode'

export interface ImageMetadataSuggestion {
  value: string
  label: string
  source: 'builtin' | 'personal' | 'division'
  version: string | null
  provider: string | null
  updated_at: string | null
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
