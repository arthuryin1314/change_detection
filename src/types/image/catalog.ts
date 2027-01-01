import type { InferenceTaskKind } from '@/types/task/center'

export type ImageMapStatus = 'pending' | 'publishing' | 'ready' | 'failed' | 'unavailable'

export interface ImageRecord {
  id: number
  image_name: string
  resolution: number | null
  resolution_x?: string | number | null
  resolution_y?: string | number | null
  content_version?: string | null
  image_version: string
  capture_date: string | null
  satellite: string | null
  image_type: string | null
  region_code: string | null
  region_name: string | null
  img_path: string | null
  bbox: number[] | null
  layer_name: string | null
  wms_url: string | null
  map_status?: ImageMapStatus
  map_error?: string | null
  upload_time: string | null
}

export interface ImageReference {
  kind: InferenceTaskKind
  business_id: string
  task_id: number | null
  status: string
  history_available: boolean
}

export interface ImageMutationPreview {
  image_id: number
  image_version: string
  references: ImageReference[]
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
