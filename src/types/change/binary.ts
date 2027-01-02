import type { InferenceWaitReason } from '@/types/result/inferenceProgress'
import type { ResultModelVersion } from '@/types/model/productionCatalog'

export type BinaryChangeStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'TIMEOUT' | 'CANCELLED' | 'STOPPING' | 'STOPPED'
export type BinaryChangeRasterStatus = 'available' | 'temporarily_unreadable' | 'pending_verification' | 'missing' | 'corrupt'

export interface BinaryChangeInput {
  before_image_id: number
  after_image_id: number
  model_id: number
  before_content_version?: string
  after_content_version?: string
  selected_version_id: number
  selected_version: string
}

export interface BinaryChangePreparation {
  input: BinaryChangeInput
  beforeName: string
  afterName: string
}

export interface BinaryChangeRetry {
  task_id: string
  personal_task_id: number
  expected_attempt_no: number
}

type BinaryChangeFailure = { code: string; message: string }

export interface BinaryChangeRepair {
  id: string
  task_id: string
  request_id: string
  personal_task_id: number
  status: BinaryChangeStatus
  execution_stage: 'PREPARING' | 'INFERENCING' | 'RECOVERING' | null
  failure: BinaryChangeFailure | null
  created_at: string
  finished_at: string | null
}

export interface BinaryChangeAttempt {
  attempt_no: number
  status: 'PROCESSING' | 'SUCCEEDED' | 'FAILED' | 'TIMEOUT' | 'CANCELLED' | 'STOPPING' | 'STOPPED'
  started_at: string
  finished_at: string | null
  failure: BinaryChangeFailure | null
}

export interface BinaryChangeImageSource {
  id: number
  name: string
  capture_date: string | null
  content_version?: string | null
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
  request_id?: string | null
  personal_task_id?: number | null
  attempt_no?: number | null
  attempts?: BinaryChangeAttempt[]
  history_succeeded?: boolean
  history_task_id?: string | null
  retry_original_allowed?: boolean
  retry_unavailable_reason?: string | null
  input_unavailable_reason?: string | null
  original_version_status?: ResultModelVersion['status'] | null
  current_model?: BinaryChangeModelSource | null
  selected_version_id?: number | null
  selected_version?: string | null
  status: BinaryChangeStatus
  can_cancel?: boolean
  can_stop?: boolean
  stop_preserves_shared_work?: boolean
  wait_reason?: InferenceWaitReason | null
  source: {
    before: BinaryChangeImageSource
    after: BinaryChangeImageSource
    model: BinaryChangeModelSource
  }
  failure: BinaryChangeFailure | null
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
  raster_status: BinaryChangeRasterStatus
  raster_message: string | null
  repair_allowed?: boolean
  repair_unavailable_reason?: string | null
  repair?: BinaryChangeRepair | null
  changed_pixels: number | null
  artifact: {
    width: number
    height: number
    crs: string
    transform: number[]
    nodata: number
    valid_pixels: number
  } | null
  raster_url: string | null
  preview_url: string | null
  report_url: string | null
}
