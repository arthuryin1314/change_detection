import type { InferenceWaitReason } from '@/types/result/inferenceProgress'

export type IdentificationResultStatus = 'PROCESSING' | 'SUCCEEDED' | 'FAILED'
export type IdentificationAreaStatus = 'NOT_COMPUTED' | 'SUCCEEDED' | 'FAILED'
export type IdentificationArtifactStatus = 'AVAILABLE' | 'BUSY' | 'UNVERIFIED' | 'UNREADABLE' | 'MISSING'

export interface IdentificationArtifactCheck {
  status: IdentificationArtifactStatus
  missing: Array<'classes.tif' | 'valid_mask.tif'>
}

export interface CreateIdentificationResultPayload {
  image_id: number
  model_id: number
  repair_result_id?: string
}

export interface IdentificationResultReference {
  result_id: string
  status: IdentificationResultStatus
  task_status?: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'TIMEOUT'
  wait_reason?: InferenceWaitReason | null
  failure?: { code: string; message: string } | null
}

export interface IdentificationClassDefinition {
  id: number
  name: string
}

export interface ResultSourceSnapshot {
  image: {
    id: number
    name: string | null
    capture_date?: string | null
    satellite?: string | null
    resolution?: number | string | null
  }
  model: {
    id: number
    name: string | null
    version_id?: number
    version?: string
    image_digest?: string
    code_config_sha256?: string
    weight_sha256?: string
    package_sha256?: string
  }
}

export interface IdentificationResultGrid {
  crs: string | null
  transform: number[] | null
  width: number | null
  height: number | null
  resolution: number[] | null
  bounds: number[] | null
}

export interface IdentificationResultDetail extends IdentificationResultReference {
  model_available: boolean
  source_image_id: number | null
  source_model_id: number | null
  source: ResultSourceSnapshot | null
  identity_sha256: string
  image_content_sha256: string
  weight_content_sha256?: string
  inference_parameters: Record<string, unknown>
  classification_scheme_version: string
  pipeline_version: string
  grid_policy_version: string
  classes: IdentificationClassDefinition[]
  started_at: string
  completed_at: string | null
  failure_detail: string | null
  area_status: IdentificationAreaStatus
  class_area_m2: number[] | null
  area_completed_at: string | null
  area_failure_detail: string | null
  artifact_check?: IdentificationArtifactCheck
  grid?: IdentificationResultGrid
}

export interface IdentificationHistoryDetail extends IdentificationResultDetail {
  crs_label: string
  render_status: IdentificationArtifactStatus | 'UNAVAILABLE'
  render_grid: {
    crs: 'EPSG:3857'
    bounds: [number, number, number, number]
  } | null
  render_error: string | null
}

export interface IdentificationHistoryItem {
  model_available: boolean
  result_id: string
  source: ResultSourceSnapshot | null
  completed_at: string
  area_status: IdentificationAreaStatus
}

export interface IdentificationHistoryPage {
  items: IdentificationHistoryItem[]
  total: number
  page: number
  page_size: number
}

export type IdentificationResultResolution =
  | { status: 'MISSING' }
  | { status: 'PROCESSING' }
  | { status: 'FAILED'; failure_detail: string | null }
  | { status: 'UNAVAILABLE' }
  | { status: 'SUCCEEDED'; result: IdentificationResultDetail }

export interface IdentificationAreaSummary {
  result_id: string
  identity_sha256: string
  area_status: 'SUCCEEDED'
  class_area_m2: number[]
  area_completed_at: string
  area_failure_detail: null
}

export interface RenderIdentificationResultParams {
  bbox: string
  width: number
  height: number
  srs: string
  classes: number[]
}
