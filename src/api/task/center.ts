import { AxiosError } from 'axios'
import request from '@/utils/http/request'
import { isRecord } from '@/utils/http/apiError'
import { inferenceWaitReasons } from '@/types/result/inferenceProgress'
import { isChangeMappingProgress, readChangeModel } from '@/api/change/classificationContract'
import { isVectorExportItem } from '@/api/result/vectorExport'
import { isPdfReportItem } from '@/api/change/pdfReport'
import { isChangeZipItem } from '@/api/change/changeZip'
import {
  attemptStatuses, taskKinds, taskStatuses,
  type PersonalTask, type TaskAttempt, type TaskDetail, type TaskPage, type TaskPageQuery, type TaskRemovalPreview,
} from '@/types/task/center'

const path = '/tasks'
const options = { timeout: 10000, silentError: true }

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function id(value: unknown): value is number {
  return count(value) && value > 0
}

function date(value: unknown): boolean {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function nullableText(value: unknown): boolean {
  return value === null || typeof value === 'string'
}

function period(value: unknown): boolean {
  return isRecord(value)
    && ['PENDING', 'PROCESSING', 'SUCCEEDED'].some(status => status === value.status)
    && (value.source == null || ['REUSED', 'CREATED', 'WAITING'].some(source => source === value.source))
    && (value.task_status == null || ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'TIMEOUT', 'CANCELLED', 'STOPPING', 'STOPPED'].some(status => status === value.task_status))
    && (value.wait_reason == null || inferenceWaitReasons.some(reason => reason === value.wait_reason))
    && (value.execution_stage == null || ['PREPARING', 'INFERENCING', 'RECOVERING'].some(stage => stage === value.execution_stage))
    && (value.queue_position == null || id(value.queue_position))
    && (value.failure == null || (isRecord(value.failure) && typeof value.failure.message === 'string'))
}

function personalTask(value: unknown): value is PersonalTask {
  if (!isRecord(value)) return false
  const { target, periods } = value
  return id(value.id) && taskKinds.some(kind => kind === value.kind) && typeof value.title === 'string'
    && taskStatuses.some(status => status === value.status) && typeof value.phase === 'string'
    && (value.can_cancel === undefined || typeof value.can_cancel === 'boolean')
    && (value.can_stop === undefined || typeof value.can_stop === 'boolean')
    && (value.stop_requested_at == null || date(value.stop_requested_at))
    && (value.stop_confirmed_at == null || date(value.stop_confirmed_at))
    && (value.stop_preserves_shared_work === undefined || typeof value.stop_preserves_shared_work === 'boolean')
    && date(value.created_at) && date(value.updated_at) && count(value.revision)
    && (value.current_attempt_no == null || id(value.current_attempt_no))
    && (periods === null || isRecord(periods) && period(periods.before) && period(periods.after))
    && (value.queue_position === null || id(value.queue_position))
    && (value.wait_reason === null || inferenceWaitReasons.some(reason => reason === value.wait_reason))
    && (target === null || isRecord(target) && target.kind === value.kind && typeof target.id === 'string'
      && (target.result_id == null || typeof target.result_id === 'string')
      && (target.request_id == null || typeof target.request_id === 'string')
      && (target.threshold == null || typeof target.threshold === 'number' && Number.isFinite(target.threshold))
      && (target.history_succeeded == null || typeof target.history_succeeded === 'boolean')
      && (target.history_available == null || typeof target.history_available === 'boolean')
      && isChangeMappingProgress(target)
      && [target.model_name, target.model_version, target.selected_model_version]
        .every(value => value == null || typeof value === 'string')
      && [target.model, target.current_model].every(value => value === undefined || readChangeModel(value) !== undefined)
      && [target.before_sha256, target.after_sha256].every(hash => hash == null || typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash))
      && [target.image_content_version, target.before_image_content_version, target.after_image_content_version]
        .every(version => version == null || typeof version === 'string' && /^[0-9a-f]{32}$/.test(version))
      && [target.image_id, target.before_image_id, target.after_image_id, target.model_id, target.selected_model_version_id]
        .every(value => value == null || id(value)))
    && nullableText(value.failure_reason) && nullableText(value.retry_unavailable_reason)
    && (value.input_unavailable_reason === undefined || nullableText(value.input_unavailable_reason))
    && (value.kind === 'vector_export'
      ? target === null && isVectorExportItem(value.export_item)
      : value.export_item == null)
    && (value.kind === 'pdf_report'
      ? isPdfReportItem(value.report_item) && value.report_item.task_id === value.id
      : value.report_item == null)
    && (value.kind === 'change_zip'
      ? isRecord(target) && isChangeZipItem(value.zip_item) && target.id === String(value.zip_item.id)
        && target.result_id === value.zip_item.result_id
      : value.zip_item == null)
    && typeof value.legacy_unverified === 'boolean'
}

function attempt(value: unknown): value is TaskAttempt {
  return isRecord(value) && id(value.number) && attemptStatuses.some(status => status === value.status)
    && date(value.started_at) && (value.finished_at === null || date(value.finished_at))
    && nullableText(value.failure_reason)
}

function invalidTaskResponse(): AxiosError {
  return new AxiosError('暂时无法读取任务，请稍后再试。', AxiosError.ERR_BAD_RESPONSE)
}

export async function getTaskPage(query: TaskPageQuery, signal?: AbortSignal): Promise<TaskPage> {
  const data: unknown = await request.get(path, { ...options, signal, params: query })
  if (!isRecord(data) || !Array.isArray(data.items) || !data.items.every(personalTask)
    || !count(data.total) || !count(data.active_count)) throw invalidTaskResponse()
  return { items: data.items, total: data.total, active_count: data.active_count }
}

export async function getTaskDetail(taskId: number, signal?: AbortSignal): Promise<TaskDetail> {
  const data: unknown = await request.get(`${path}/${taskId}`, { ...options, signal })
  return readTaskDetail(data, taskId)
}

function readTaskDetail(data: unknown, taskId: number): TaskDetail {
  if (!isRecord(data)) throw invalidTaskResponse()
  const { attempts } = data
  if (!Array.isArray(attempts) || !attempts.every(attempt) || !personalTask(data) || data.id !== taskId) {
    throw invalidTaskResponse()
  }
  return { ...data, attempts }
}

export async function previewTaskRemoval(taskId: number, signal: AbortSignal): Promise<TaskRemovalPreview> {
  const data: unknown = await request.post(`${path}/${taskId}/removal-preview`, undefined, { ...options, readOnly: true, signal })
  if (!isRecord(data)) throw invalidTaskResponse()
  const { confirmation_token, images, retained_results } = data
  if (typeof confirmation_token !== 'string' || confirmation_token.length === 0
    || !Array.isArray(images) || !images.every(image => isRecord(image) && id(image.id) && typeof image.name === 'string')
    || !Array.isArray(retained_results)
    || !retained_results.every(result => isRecord(result) && typeof result.id === 'string' && typeof result.name === 'string')) {
    throw invalidTaskResponse()
  }
  return { confirmation_token, images, retained_results }
}

export async function cancelQueuedTask(taskId: number, attemptNo: number): Promise<void> {
  const result: unknown = await request.post(`${path}/${taskId}/cancel`, { expected_attempt_no: attemptNo }, options)
  if (result !== null) throw invalidTaskResponse()
}

export async function stopRunningTask(taskId: number, attemptNo: number): Promise<TaskDetail> {
  const data: unknown = await request.post(`${path}/${taskId}/stop`, { expected_attempt_no: attemptNo }, options)
  return readTaskDetail(data, taskId)
}

export async function confirmTaskRemoval(taskId: number, confirmationToken: string): Promise<void> {
  const result: unknown = await request.post(`${path}/${taskId}/remove`, { confirmation_token: confirmationToken }, options)
  if (result !== null) throw invalidTaskResponse()
}
