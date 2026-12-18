export interface SegmentPayload {
  image_id: number
  model_id: number
  bbox: string
  width: number
  height: number
  srs: string
  classes: number[]
}

export interface SegmentResult {
  image: string
  bbox: string
}
