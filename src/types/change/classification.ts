export type ChangeResultStatus = 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'STOPPING' | 'STOPPED'
export const changeMappingStatuses = [
  'NOT_STARTED', 'RUNNING', 'RECOVERY_PENDING', 'STOPPING', 'FAILED', 'STOPPED',
  'SUCCEEDED', 'LEGACY_NO_MAP', 'UNVERIFIED',
] as const
export type ChangeMappingStatus = typeof changeMappingStatuses[number]
export const changeMappingStages = ['QUEUED', 'GENERATING', 'VERIFYING'] as const

export interface ChangeMappingProgress {
  mapping_status?: ChangeMappingStatus | null
  mapping_stage?: typeof changeMappingStages[number] | null
  mapping_attempt_id?: string | null
  mapping_can_stop?: boolean | null
  mapping_can_regenerate?: boolean | null
  mapping_message?: string | null
}

import type {
  IdentificationAreaStatus,
  IdentificationArtifactCheck,
  IdentificationClassDefinition,
  IdentificationResultReference,
  ResultSourceSnapshot,
} from '@/types/identification/results'
import type { ResultModelVersion } from '@/types/model/productionCatalog'

export interface CreateChangeResultPayload {
  request_id: string
  before_image_id: number
  after_image_id: number
  model_id: number
  before_image_content_version?: string
  after_image_content_version?: string
  selected_model_version_id?: number
  selected_model_version?: string
}

export interface RetryChangeResultPayload {
  request_id: string
}

export interface ChangeResultInputs {
  before_image_id: number
  after_image_id: number
  model_id: number | null
  before_image_content_version?: string | null
  after_image_content_version?: string | null
  selected_model_version_id?: number | null
  selected_model_version?: string | null
}

export interface ChangeModelSelection {
  version_id: number
  version: string
}

export type ChangeResultModel = ResultModelVersion

export interface ChangeTaskMetadata {
  latest_request_id?: string | null
  canonical_request_id?: string | null
  task_id?: number | null
  current_attempt_no?: number | null
  can_cancel?: boolean
  can_stop?: boolean
  stop_preserves_shared_work?: boolean
  disposition?: 'ACCEPTED' | 'MERGED' | 'REUSED'
  model?: ChangeResultModel | null
  current_model?: ChangeResultModel | null
  retry_unavailable_reason?: string | null
  input_unavailable_reason?: string | null
}

export interface ChangePeriodProgress extends Pick<IdentificationResultReference, 'wait_reason' | 'failure'> {
  status: 'PENDING' | 'PROCESSING' | 'SUCCEEDED'
  result_id?: string
  identity_sha256?: string
  source?: 'REUSED' | 'CREATED' | 'WAITING' | null
  task_status?: IdentificationResultReference['task_status'] | null
  execution_stage?: 'PREPARING' | 'INFERENCING' | 'RECOVERING' | null
  artifact_check?: IdentificationArtifactCheck
  area_status?: IdentificationAreaStatus
  class_area_m2?: number[] | null
  classes?: IdentificationClassDefinition[]
  result_source?: ResultSourceSnapshot | null
}

// 查询失败时也会返回已就绪期次的完整信息，旧记录可能只有失败原因。
export interface ChangePeriodSnapshot extends Omit<ChangePeriodProgress, 'status'> {
  status?: ChangePeriodProgress['status'] | 'FAILED' | 'TIMEOUT'
  reason?: string
}

export interface ChangeResultReference extends ChangeTaskMetadata, ChangeMappingProgress {
  result_id: number
  request_id: string
  status: ChangeResultStatus
  matrix_status?: 'NOT_READY' | 'READY'
  phase: string
  inputs: ChangeResultInputs
  periods: {
    before: ChangePeriodProgress
    after: ChangePeriodProgress
  }
  started_at: string
  heartbeat_at: string
  checking?: boolean
  completed_at: string | null
  error_code?: string
  error_message?: string
  error_data?: ChangeResultErrorData
}

export interface ChangeResultSnapshot {
  result_id: string
  identity_sha256: string
  source_image_id: number
  source_model_id: number | null
  source?: ResultSourceSnapshot | null
  image_content_sha256: string
  weight_content_sha256?: string
  inference_parameters: Record<string, unknown>
  classification_scheme_version: string
  pipeline_version: string
  grid_policy_version: string
  area_status?: IdentificationAreaStatus
  class_area_m2?: number[] | null
  area_completed_at?: string | null
  area_failure_detail?: string | null
  artifact_check?: IdentificationArtifactCheck
}

export interface ChangeResultDetail extends ChangeResultReference {
  status: 'PROCESSING' | 'SUCCEEDED' | 'FAILED'
  matrix_status?: 'READY'
  calculated_at: string
  classes: Array<{ id: number; name: string }>
  before: ChangeResultSnapshot
  after: ChangeResultSnapshot
  matrix_m2: number[][]
  common_valid_area_m2: number
  transition?: ChangeTransitionSnapshot | null
  artifacts?: ChangeResultArtifacts | null
  grid?: {
    crs: string
    transform: number[]
    width: number
    height: number
    bounds: number[]
  }
  before_window?: number[] | null
  after_window?: number[] | null
  analysis?: {
    calculation_version: string
    grid_policy_version: string
    identity_sha256: string | null
    alignment_mode?: 'DIRECT' | 'WARPED'
    reference_period?: 'before' | 'after'
    resolution: number[] | null
    resampling?: 'none' | 'nearest'
    coordinate_transform_tolerance?: number
    alignment_tolerance_pixels?: number
    pixel_size_rtol?: number
    edge_rule?: 'target_pixel_center_full_cell'
  }
}

export interface ChangeTransitionSnapshot {
  classification_scheme_version?: string | null
  nodata_value?: number | null
  transition_pixel_counts?: number[] | null
  transition_area_m2?: number[] | null
  unchanged_pixel_count?: number | null
  unchanged_area_m2?: number | null
  nodata_pixel_count?: number | null
  nodata_area_m2?: number | null
}

export interface ChangeArtifactDescriptor {
  filename: string
  media_type: string
  url?: string
  width?: number
  height?: number
  max_edge?: number
  nodata_value?: number
}

export interface ChangeResultArtifacts {
  artifact_version?: string | null
  transition_geotiff?: ChangeArtifactDescriptor
  visualization_png?: ChangeArtifactDescriptor
  legend?: ChangeArtifactDescriptor
}

export type ChangeHistoryMode = 'classification' | 'binary'
export type ChangeHistoryDeletionId = number | `binary:${string}`

export interface ChangeHistoryDeletionPreview extends HistoryDeletionPreview<ChangeHistoryDeletionId> {
  binary_repairs_to_stop?: number
  pdf_reports_to_delete?: number
  pdf_reports_to_stop?: number
  change_zips_to_delete?: number
  change_zips_to_stop?: number
  binary_rasters_to_delete?: number
}

interface HistoryImageSource {
  name: string | null
  capture_date: string | null
}

interface ChangeHistoryItemBase {
  completed_at: string | null
  result_status: 'AVAILABLE' | 'INCOMPLETE'
  source: {
    before: HistoryImageSource
    after: HistoryImageSource
    model: { name: string | null }
  }
}

export type ChangeHistoryItem = ChangeHistoryItemBase & (
  | {
    mode: 'classification'
    result_id: number
    model_available: boolean
    model?: ChangeResultModel | null
    mapping_status?: ChangeMappingStatus
  }
  | { mode: 'binary'; result_id: string }
)

export interface ChangeHistoryPage {
  items: ChangeHistoryItem[]
  total: number
  page: number
  page_size: number
}

export interface ChangeHistoryDetail extends ChangeResultDetail {
  model_available: boolean
}

export interface ChangeResultErrorData {
  request_id?: string
  status?: 'FAILED'
  phase?: string
  error_code?: string
  reason_code?: string
  retryable?: boolean
  submission_status?: 'not_accepted'
  can_resubmit?: boolean
  periods?: Partial<Record<keyof ChangeResultReference['periods'], ChangePeriodSnapshot>>
}
import type { HistoryDeletionPreview } from '@/types/result/historyDeletion'
