import { AxiosError } from 'axios'
import request from '@/utils/http/request'
import { confirmHistoryDeletion, readHistoryDeletionPreview } from '@/api/history/deletion'
import type { HistoryDeletionConfirmation, HistoryDeletionPreview } from '@/types/result/historyDeletion'
import { isRecord } from '@/utils/http/apiError'
import { resultModelVersionLabels } from '@/utils/model/resultModel'
import { inferenceWaitReasons } from '@/types/result/inferenceProgress'
import type {
  CreateIdentificationResultPayload,
  IdentificationAreaSummary,
  IdentificationHistoryPage,
  IdentificationHistoryDetail,
  IdentificationResultDetail,
  IdentificationResultReference,
  RenderIdentificationResultParams,
  RetryIdentificationResultPayload,
} from '@/types/identification/results'

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const resultIdentifier = /^[\w-]{1,120}$/

function positiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function nullableText(value: unknown): boolean {
  return value == null || typeof value === 'string'
}

function modelSnapshot(value: unknown): boolean {
  return value == null || isRecord(value)
    && (value.id === null || positiveId(value.id))
    && (value.version_id === null || positiveId(value.version_id))
    && [value.name, value.version].every(field => field === null || typeof field === 'string')
    && typeof value.status === 'string' && Object.hasOwn(resultModelVersionLabels, value.status)
}

function readIdentificationReceipt<T extends IdentificationResultReference>(
  value: T, expected: { requestId?: string; resultId?: string; taskId?: number },
): T {
  if (!isRecord(value) || typeof value.result_id !== 'string' || !resultIdentifier.test(value.result_id)
    || !['PROCESSING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'STOPPING', 'STOPPED'].includes(value.status)
    || (expected.resultId !== undefined && value.result_id !== expected.resultId)
    || (expected.requestId !== undefined && value.request_id !== expected.requestId)
    || (expected.taskId !== undefined && value.task_id !== expected.taskId)
    || ![value.request_id, value.latest_request_id].every(id => id == null || typeof id === 'string' && uuid.test(id))
    || (value.latest_result_id != null && (typeof value.latest_result_id !== 'string' || !resultIdentifier.test(value.latest_result_id)))
    || ![value.task_id, value.attempt_no, value.current_attempt_no, value.queue_position,
      value.source_image_id, value.source_model_id, value.selected_model_version_id].every(id => id == null || positiveId(id))
    || (value.image_content_version != null
      && (typeof value.image_content_version !== 'string' || !/^[a-f0-9]{32}$/.test(value.image_content_version)))
    || (value.image_content_sha256 != null && typeof value.image_content_sha256 !== 'string')
    || (value.updated_at != null && (typeof value.updated_at !== 'string' || !Number.isFinite(Date.parse(value.updated_at))))
    || (value.wait_reason != null && !inferenceWaitReasons.some(reason => reason === value.wait_reason))
    || (value.task_status !== undefined && !['QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'TIMEOUT', 'CANCELLED', 'STOPPING', 'STOPPED'].includes(value.task_status))
    || (value.can_cancel !== undefined && typeof value.can_cancel !== 'boolean')
    || (value.can_stop !== undefined && typeof value.can_stop !== 'boolean')
    || (value.stop_preserves_shared_work !== undefined && typeof value.stop_preserves_shared_work !== 'boolean')
    || (value.execution_stage != null && !['PREPARING', 'INFERENCING', 'RECOVERING'].includes(value.execution_stage))
    || (value.failure != null && (!isRecord(value.failure)
      || typeof value.failure.code !== 'string' || typeof value.failure.message !== 'string'))
    || (value.retryable !== undefined && typeof value.retryable !== 'boolean')
    || ![value.failure_detail, value.retry_unavailable_reason, value.input_unavailable_reason, value.selected_model_version].every(nullableText)
    || !modelSnapshot(value.model) || !modelSnapshot(value.current_model)
    || (value.source != null && (!isRecord(value.source) || !isRecord(value.source.image) || !positiveId(value.source.image.id)))) {
    throw new AxiosError('暂时无法读取识别任务回执，请稍后核对原提交。', AxiosError.ERR_BAD_RESPONSE)
  }
  if (value.request_id != null && (
    !positiveId(value.task_id) || !positiveId(value.attempt_no) || !positiveId(value.current_attempt_no)
    || value.current_attempt_no < value.attempt_no || value.latest_result_id == null || value.latest_request_id === undefined
    || (value.current_attempt_no > value.attempt_no && value.latest_request_id === null)
    || value.source_image_id === undefined || value.source_model_id === undefined
    || value.image_content_version === undefined || typeof value.image_content_sha256 !== 'string'
    || !/^[a-f0-9]{64}$/.test(value.image_content_sha256) || value.updated_at == null
  )) {
    throw new AxiosError('暂时无法核对识别任务的尝试、原影像或进度。', AxiosError.ERR_BAD_RESPONSE)
  }
  return value
}

export function listIdentificationHistory(
  page: number,
  pageSize: number,
): Promise<IdentificationHistoryPage> {
  return request.get<IdentificationHistoryPage>('/identification-results/history', {
    params: { page, page_size: pageSize },
    silentError: true,
  })
}

export function getIdentificationHistory(
  resultId: string,
): Promise<IdentificationHistoryDetail> {
  return request.get<IdentificationHistoryDetail>(`/identification-results/history/${resultId}`, {
    silentError: true,
  })
}

export function previewIdentificationHistoryDeletion(resultIds: string[]): Promise<HistoryDeletionPreview<string>> {
  return request.post<unknown>('/identification-results/history/delete-preview', {
    result_ids: resultIds,
  }, { silentError: true, readOnly: true }).then(value => readHistoryDeletionPreview(value, isIdentificationResultId, resultIds))
}

function isIdentificationResultId(value: unknown): value is string {
  return typeof value === 'string' && resultIdentifier.test(value)
}

export function confirmIdentificationHistoryDeletion(
  token: string, resultIds: string[],
): Promise<HistoryDeletionConfirmation<string>> {
  return confirmHistoryDeletion('/identification-results/history/delete-confirm', token, isIdentificationResultId, resultIds)
}

export function createIdentificationResult(
  data: CreateIdentificationResultPayload,
): Promise<IdentificationResultReference> {
  return request.post<IdentificationResultReference>('/identification-results', data, {
    timeout: 300000,
    silentError: true,
  }).then(result => readIdentificationReceipt(result, { requestId: data.request_id }))
}

export function getIdentificationResult(resultId: string, signal?: AbortSignal): Promise<IdentificationResultDetail> {
  return request.get<IdentificationResultDetail>(`/identification-results/${resultId}`, {
    silentError: true,
    signal,
  }).then(result => readIdentificationReceipt(result, { resultId }))
}

export function getIdentificationRequest(requestId: string, signal?: AbortSignal): Promise<IdentificationResultDetail> {
  return request.get<IdentificationResultDetail>(`/identification-results/requests/${encodeURIComponent(requestId)}`, {
    silentError: true,
    signal,
  }).then(result => readIdentificationReceipt(result, { requestId }))
}

export function retryIdentificationResult(
  resultId: string,
  data: RetryIdentificationResultPayload,
): Promise<IdentificationResultReference> {
  return request.post<IdentificationResultReference>(`/identification-results/${resultId}/retry`, data, {
    silentError: true,
  }).then(result => readIdentificationReceipt(result, { requestId: data.request_id, taskId: data.task_id }))
}

export function calculateIdentificationResultAreas(
  resultId: string,
  identitySha256: string,
): Promise<IdentificationAreaSummary> {
  return request.post<IdentificationAreaSummary>(`/identification-results/${resultId}/areas`, undefined, {
    params: { identity_sha256: identitySha256 },
    timeout: 300000,
    silentError: true,
  })
}

export function renderIdentificationResult(
  resultId: string,
  render: RenderIdentificationResultParams,
  signal?: AbortSignal,
): Promise<Blob> {
  const params = new URLSearchParams({
    bbox: render.bbox,
    width: String(render.width),
    height: String(render.height),
    srs: render.srs,
  })
  render.classes.forEach(classId => params.append('classes', String(classId)))

  return request.get<Blob>(`/identification-results/${resultId}/render`, {
    params,
    signal,
    responseType: 'blob',
    silentError: true,
    errorSource: 'map',
    fileFormat: 'png',
  })
}
