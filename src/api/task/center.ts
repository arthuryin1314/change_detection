import { AxiosError } from 'axios'
import request from '@/utils/http/request'
import { isRecord } from '@/utils/http/apiError'
import { inferenceWaitReasons } from '@/types/result/inferenceProgress'
import {
  attemptStatuses, taskKinds, taskStatuses,
  type PersonalTask, type TaskAttempt, type TaskDetail, type TaskPage, type TaskPageQuery,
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
    && (value.task_status == null || ['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'TIMEOUT'].some(status => status === value.task_status))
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
    && date(value.created_at) && date(value.updated_at) && count(value.revision)
    && (periods === null || isRecord(periods) && period(periods.before) && period(periods.after))
    && (value.queue_position === null || id(value.queue_position))
    && (value.wait_reason === null || inferenceWaitReasons.some(reason => reason === value.wait_reason))
    && (target === null || isRecord(target) && target.kind === value.kind && typeof target.id === 'string'
      && (target.result_id == null || typeof target.result_id === 'string')
      && [target.model_name, target.model_version].every(value => value == null || typeof value === 'string')
      && [target.before_sha256, target.after_sha256].every(hash => hash == null || typeof hash === 'string' && /^[0-9a-f]{64}$/.test(hash))
      && [target.image_id, target.before_image_id, target.after_image_id, target.model_id].every(value => value == null || id(value)))
    && nullableText(value.failure_reason) && nullableText(value.retry_unavailable_reason)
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
  if (!isRecord(data)) throw invalidTaskResponse()
  const { attempts } = data
  if (!Array.isArray(attempts) || !attempts.every(attempt) || !personalTask(data) || data.id !== taskId) {
    throw invalidTaskResponse()
  }
  return { ...data, attempts }
}
