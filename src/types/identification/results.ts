import type { InferenceWaitReason } from '@/types/result/inferenceProgress'
import type { ResultModelVersion } from '@/types/model/productionCatalog'

export type IdentificationResultStatus = 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'STOPPING' | 'STOPPED'
export type IdentificationAreaStatus = 'NOT_COMPUTED' | 'SUCCEEDED' | 'FAILED'
export type IdentificationArtifactStatus = 'AVAILABLE' | 'BUSY' | 'UNVERIFIED' | 'UNREADABLE' | 'MISSING'

export interface IdentificationArtifactCheck {
  status: IdentificationArtifactStatus
  missing: Array<'classes.tif' | 'valid_mask.tif'>
}

export interface CreateIdentificationResultPayload {
  image_id: number
  model_id: number
  request_id?: string
  image_content_version?: string
  selected_model_version_id?: number
  selected_model_version?: string
  repair_result_id?: string
}

export interface RetryIdentificationResultPayload {
  request_id: string
  task_id: number
  attempt_no: number
}

export interface IdentificationResultReference {
  result_id: string
  status: IdentificationResultStatus
  task_status?: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'TIMEOUT' | 'CANCELLED' | 'STOPPING' | 'STOPPED'
  can_cancel?: boolean
  can_stop?: boolean
  stop_preserves_shared_work?: boolean
  wait_reason?: InferenceWaitReason | null
  failure?: { code: string; message: string } | null
  request_id?: string | null
  task_id?: number | null
  attempt_no?: number | null
  latest_result_id?: string | null
  latest_request_id?: string | null
  current_attempt_no?: number | null
  updated_at?: string | null
  execution_stage?: 'PREPARING' | 'INFERENCING' | 'RECOVERING' | null
  queue_position?: number | null
  retryable?: boolean
  retry_unavailable_reason?: string | null
  input_unavailable_reason?: string | null
  model?: ResultModelVersion | null
  current_model?: ResultModelVersion | null
  image_content_version?: string | null
  selected_model_version?: string | null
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
    resolution_x?: number | string | null
    resolution_y?: number | string | null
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
  model?: ResultModelVersion | null
}

export interface IdentificationHistoryPage {
  items: IdentificationHistoryItem[]
  total: number
  page: number
  page_size: number
}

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
