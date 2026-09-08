export type IdentificationResultStatus = 'PROCESSING' | 'SUCCEEDED' | 'FAILED'
export type IdentificationAreaStatus = 'NOT_COMPUTED' | 'SUCCEEDED' | 'FAILED'

export interface CreateIdentificationResultPayload {
  image_id: number
  model_id: number
}

export interface IdentificationResultReference {
  result_id: string
  status: IdentificationResultStatus
}

export interface IdentificationClassDefinition {
  id: number
  name: string
}

export interface IdentificationResultDetail extends IdentificationResultReference {
  source_image_id: number
  source_model_id: number
  identity_sha256: string
  classes: IdentificationClassDefinition[]
  failure_detail: string | null
  area_status: IdentificationAreaStatus
  class_area_m2: number[] | null
  area_completed_at: string | null
  area_failure_detail: string | null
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
