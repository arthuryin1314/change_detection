import type { ChangeMappingProgress, ChangePeriodSnapshot } from '@/types/change/classification'
import type { ResultModelVersion } from '@/types/model/productionCatalog'
import type { InferenceWaitReason } from '@/types/result/inferenceProgress'
import type { VectorExportItem } from '@/types/result/vectorExport'
import type { PdfReportItem } from '@/types/change/pdfReport'
import type { ChangeZipItem } from '@/types/change/changeZip'

export const taskKinds = ['identification', 'binary_change', 'classification_change', 'binary_repair', 'vector_export', 'pdf_report', 'change_zip'] as const
export const taskStatuses = ['QUEUED', 'RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED', 'STOPPING', 'STOPPED'] as const
export const attemptStatuses = ['PROCESSING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'TIMEOUT', 'CANCELLED', 'STOPPING', 'STOPPED'] as const

export type TaskKind = typeof taskKinds[number]
export type InferenceTaskKind = Exclude<TaskKind, 'vector_export' | 'binary_repair' | 'pdf_report' | 'change_zip'>
export type TaskStatus = typeof taskStatuses[number]

export interface TaskPageQuery {
  page: number
  limit: number
  kind?: TaskKind
  status?: 'active' | 'complete' | 'failed'
}

export interface TaskTarget extends ChangeMappingProgress {
  kind: Exclude<TaskKind, 'vector_export'>
  id: string
  result_id?: string | null
  request_id?: string | null
  image_id?: number | null
  image_content_version?: string | null
  before_image_id?: number | null
  after_image_id?: number | null
  model_id?: number | null
  model_name?: string | null
  model_version?: string | null
  threshold?: number | null
  history_succeeded?: boolean | null
  history_available?: boolean | null
  selected_model_version_id?: number | null
  selected_model_version?: string | null
  model?: ResultModelVersion | null
  current_model?: ResultModelVersion | null
  before_sha256?: string | null
  after_sha256?: string | null
  before_image_content_version?: string | null
  after_image_content_version?: string | null
}

export interface TaskPeriod extends ChangePeriodSnapshot {
  queue_position?: number | null
}

export interface PersonalTask {
  id: number
  kind: TaskKind
  title: string
  status: TaskStatus
  can_cancel?: boolean
  can_stop?: boolean
  stop_requested_at?: string | null
  stop_confirmed_at?: string | null
  stop_preserves_shared_work?: boolean
  phase: string
  created_at: string
  updated_at: string
  revision: number
  current_attempt_no?: number | null
  periods: { before: TaskPeriod; after: TaskPeriod } | null
  queue_position: number | null
  wait_reason: InferenceWaitReason | null
  target: TaskTarget | null
  failure_reason: string | null
  retry_unavailable_reason: string | null
  input_unavailable_reason?: string | null
  legacy_unverified: boolean
  export_item?: VectorExportItem | null
  report_item?: PdfReportItem | null
  zip_item?: ChangeZipItem | null
}

export interface TaskAttempt {
  number: number
  status: typeof attemptStatuses[number]
  started_at: string
  finished_at: string | null
  failure_reason: string | null
}

export interface TaskDetail extends PersonalTask {
  attempts: TaskAttempt[]
}

export interface TaskPage {
  items: PersonalTask[]
  total: number
  active_count: number
}

export interface TaskRemovalPreview {
  confirmation_token: string
  images: { id: number; name: string }[]
  retained_results: { id: string; name: string }[]
}
