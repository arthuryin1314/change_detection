export type IdentificationResultStatus = 'PROCESSING' | 'SUCCEEDED' | 'FAILED'

export interface CreateIdentificationResultPayload {
  image_id: number
  model_id: number
}

export interface IdentificationResultReference {
  result_id: string
  status: IdentificationResultStatus
}

export interface IdentificationResultDetail extends IdentificationResultReference {
  failure_detail: string | null
}

export interface RenderIdentificationResultParams {
  bbox: string
  width: number
  height: number
  srs: string
  classes: number[]
}
