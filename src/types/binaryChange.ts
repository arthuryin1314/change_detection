export type BinaryChangeStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'TIMEOUT'

export function isBinaryChangeTaskId(value: string): boolean {
  return value.length === 32 && !/[^0-9a-f]/.test(value)
}

export interface BinaryChangeInput {
  before_image_id: number
  after_image_id: number
  model_id: number
}

export interface BinaryChangeImageSource {
  id: number
  name: string
  capture_date: string | null
}

export interface BinaryChangeModelSource {
  id: number
  name: string
  version_id: number
  version: string
  threshold: number
}

export interface BinaryChangeTask {
  task_id: string
  status: BinaryChangeStatus
  source: {
    before: BinaryChangeImageSource
    after: BinaryChangeImageSource
    model: BinaryChangeModelSource
  }
  failure: { code: string; message: string } | null
  cleanup_pending: boolean
  started_at: string | null
  finished_at: string | null
}

type BinaryChangeAreaStatistics = {
  changed_area_m2: number
  valid_area_m2: number
  change_ratio: number
} | {
  changed_area_m2: null
  valid_area_m2: null
  change_ratio: null
}

export type BinaryChangeResult = BinaryChangeTask & BinaryChangeAreaStatistics & {
  status: 'SUCCEEDED'
  changed_pixels: number
  artifact: {
    width: number
    height: number
    crs: string
    transform: number[]
    nodata: number
    valid_pixels: number
  }
}
