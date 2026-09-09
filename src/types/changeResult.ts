export type ChangeResultStatus = 'PROCESSING' | 'SUCCEEDED' | 'FAILED'

export interface CreateChangeResultPayload {
  request_id: string
  before_image_id: number
  after_image_id: number
  model_id: number
  before_result_id: string
  before_identity_sha256: string
  after_result_id: string
  after_identity_sha256: string
}

export interface ChangeResultReference {
  request_id: string
  status: ChangeResultStatus
  started_at: string
  heartbeat_at: string
  completed_at: string | null
}

export interface ChangeResultSnapshot {
  result_id: string
  identity_sha256: string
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
  before_window: number[]
  after_window: number[]
}

export interface ChangeResultErrorData {
  request_id?: string
  error_code?: string
  periods?: Record<string, { reason: string; status: string }>
}
