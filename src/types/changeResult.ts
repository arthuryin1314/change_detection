export type ChangeResultStatus = 'PROCESSING' | 'SUCCEEDED' | 'FAILED'

export interface CreateChangeResultPayload {
  request_id: string
  before_image_id: number
  after_image_id: number
  model_id: number
}

export interface RetryChangeResultPayload {
  request_id: string
}

export interface ChangeResultInputs {
  before_image_id: number
  after_image_id: number
  model_id: number
}

export interface ChangePeriodProgress {
  status: 'PENDING' | 'PROCESSING' | 'SUCCEEDED'
  result_id?: string
  identity_sha256?: string
}

export interface ChangeResultReference {
  request_id: string
  status: ChangeResultStatus
  phase: string
  inputs: ChangeResultInputs
  periods: {
    before: ChangePeriodProgress
    after: ChangePeriodProgress
  }
  started_at: string
  heartbeat_at: string
  completed_at: string | null
  error_code?: string
  error_message?: string
  error_data?: ChangeResultErrorData
}

export interface ChangeResultSnapshot {
  result_id: string
  identity_sha256: string
  area_status?: 'NOT_COMPUTED' | 'SUCCEEDED' | 'FAILED'
  class_area_m2?: number[] | null
  area_completed_at?: string | null
  area_failure_detail?: string | null
}

export interface ChangeResultDetail extends ChangeResultReference {
  status: 'SUCCEEDED'
  completed_at: string
  calculated_at: string
  classes: Array<{ id: number; name: string }>
  before: ChangeResultSnapshot
  after: ChangeResultSnapshot
  matrix_m2: number[][]
  common_valid_area_m2: number
  grid: {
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
    resolution?: number[]
    resampling?: 'none' | 'nearest'
    coordinate_transform_tolerance?: number
    alignment_tolerance_pixels?: number
    pixel_size_rtol?: number
    edge_rule?: 'target_pixel_center_full_cell'
  }
}

export interface ChangeResultErrorData {
  request_id?: string
  status?: 'FAILED'
  phase?: string
  error_code?: string
  retryable?: boolean
  periods?: Record<string, { reason: string; status: string }>
}
