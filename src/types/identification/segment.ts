import type { CreateIdentificationResultPayload } from './results'

export interface SegmentPayload extends Omit<CreateIdentificationResultPayload, 'repair_result_id'> {
  bbox: string
  width: number
  height: number
  srs: string
  classes: number[]
}

export interface SegmentResult {
  image: string
  bbox: string
  request_id?: string
  result_id?: string
}
