import { AxiosError } from 'axios'
import type { AxiosRequestConfig } from 'axios'
import request from '@/utils/http/request'
import { isRecord } from '@/utils/http/apiError'
import type { ManagedModelVersionSummary, ModelBuildDiagnostics, ModelListData, ModelListParams, ModelMetadataUpdate, ModelUploadReceiptTarget, ModelUploadResult, ModelValidationPhase, ModelValidationProgress, ModelValidationProgressState, ModelVersionStatus, ModelVersionSummary } from '@/types/model/catalog'

export function getModelList(params: ModelListParams): Promise<ModelListData> {
  return request.get<ModelListData>('/models/list', { params, silentError: true })
}

export function updateModel(id: number, metadata: ModelMetadataUpdate): Promise<null> {
  return request.put<null>(`/models/${id}`, metadata, { silentError: true })
}

export function deleteModel(id: number): Promise<{ cleanup_pending: boolean }> {
  return request.delete(`/models/${id}`, { silentError: true })
}

const versionStatuses: ReadonlySet<string> = new Set<ModelVersionStatus>([
  'UPLOADING', 'BUILDING', 'VALIDATING', 'AVAILABLE', 'BUILD_FAILED', 'VALIDATION_FAILED', 'OFFLINE',
])

function readUploadReceipt(result: unknown, { submissionId, modelId }: ModelUploadReceiptTarget): ModelUploadResult {
  if (!isRecord(result)
    || result.submission_id !== submissionId
    || typeof result.model_id !== 'number' || !Number.isSafeInteger(result.model_id) || result.model_id < 1
    || (modelId !== null && result.model_id !== modelId)
    || typeof result.version_id !== 'number' || !Number.isSafeInteger(result.version_id) || result.version_id < 1
    || typeof result.version !== 'string' || !result.version
    || typeof result.status !== 'string' || !versionStatuses.has(result.status)) {
    throw new AxiosError('暂时无法读取模型包受理结果。', AxiosError.ERR_BAD_RESPONSE)
  }
  return {
    submission_id: submissionId, model_id: result.model_id, version_id: result.version_id,
    version: result.version, status: result.status as ModelVersionStatus,
  }
}

export async function uploadModelPackage(
  data: FormData,
  target: ModelUploadReceiptTarget,
  options: Pick<AxiosRequestConfig<FormData>, 'signal' | 'onUploadProgress'>,
): Promise<ModelUploadResult> {
  data.set('submission_id', target.submissionId)
  const result = await request.post<unknown>('/models/upload', data, {
    ...options, timeout: 600000, silentError: true, errorSource: 'upload',
  })
  return readUploadReceipt(result, target)
}

export async function getModelUploadReceipt(target: ModelUploadReceiptTarget, signal: AbortSignal): Promise<ModelUploadResult> {
  const result = await request.get<unknown>(`/models/uploads/${target.submissionId}`, { signal, silentError: true })
  return readUploadReceipt(result, target)
}

export async function resolveModelUploadReceipt(target: ModelUploadReceiptTarget, signal: AbortSignal): Promise<ModelUploadResult | null> {
  const result = await request.post<unknown>(`/models/uploads/${target.submissionId}/resolve`, undefined, { signal, silentError: true })
  if (isRecord(result) && result.submission_id === target.submissionId && result.status === 'NOT_ACCEPTED') return null
  return readUploadReceipt(result, target)
}

const validationPhases: ReadonlySet<string> = new Set<ModelValidationPhase>([
  'QUEUED', 'PREPARING', 'WAITING_GPU', 'TEST_RUNNING', 'CHECKING_OUTPUT', 'VALIDATING', 'COMPLETED',
])
const validationStates: ReadonlySet<string> = new Set<ModelValidationProgressState>(['WAITING', 'RUNNING', 'FAILED', 'COMPLETED'])
const validationWaitingCodes: ReadonlySet<string> = new Set<NonNullable<ModelValidationProgress['waiting']>['code']>([
  'BUILD_QUEUE', 'BUILD_CLEANUP_PENDING', 'GPU_REQUIREMENTS', 'GPU_BUSY',
])

function isValidationProgress(value: unknown): boolean {
  if (!isRecord(value)
    || typeof value.phase !== 'string' || !validationPhases.has(value.phase)
    || typeof value.state !== 'string' || !validationStates.has(value.state)
    || (value.attempt_id !== null && (typeof value.attempt_id !== 'number' || !Number.isSafeInteger(value.attempt_id) || value.attempt_id < 1))
    || (value.updated_at !== null && typeof value.updated_at !== 'string')
    || !Array.isArray(value.steps)) return false

  const { steps, waiting, failure } = value
  return steps.every(step => isRecord(step)
    && typeof step.phase === 'string' && validationPhases.has(step.phase)
    && typeof step.state === 'string' && validationStates.has(step.state)
    && typeof step.started_at === 'string' && (step.finished_at === null || typeof step.finished_at === 'string')
    && typeof step.elapsed_seconds === 'number' && Number.isFinite(step.elapsed_seconds) && step.elapsed_seconds >= 0)
    && (waiting === null || (isRecord(waiting)
      && typeof waiting.code === 'string' && validationWaitingCodes.has(waiting.code)
      && typeof waiting.message === 'string' && typeof waiting.auto_continue === 'boolean'))
    && (failure === null || (isRecord(failure)
      && typeof failure.code === 'string' && typeof failure.message === 'string' && typeof failure.next_action === 'string'))
}

interface ModelVersionsResult {
  production_version_id: number | null
  items: (ModelVersionSummary | ManagedModelVersionSummary)[]
}

export async function getModelVersions(modelId: number): Promise<ModelVersionsResult> {
  const result = await request.get<ModelVersionsResult>(`/models/${modelId}/versions`, { silentError: true })
  if (!isRecord(result) || !Array.isArray(result.items) || result.items.some(item => !isRecord(item)
    || ('validation_progress' in item && item.validation_progress !== null && !isValidationProgress(item.validation_progress)))) {
    throw new AxiosError('暂时无法读取模型验证进度。', AxiosError.ERR_BAD_RESPONSE)
  }
  return result
}

export function getModelBuildDiagnostics(modelId: number, versionId: number): Promise<ModelBuildDiagnostics> {
  return request.get(`/models/${modelId}/versions/${versionId}/diagnostics`, { silentError: true })
}

export async function retryModelValidation(modelId: number, versionId: number): Promise<{ status: 'UPLOADING' }> {
  const receipt = await request.post<unknown>(`/models/${modelId}/versions/${versionId}/retry`, undefined, { silentError: true })
  if (!isRecord(receipt) || receipt.status !== 'UPLOADING') {
    throw new AxiosError('暂时无法读取重验回执。', AxiosError.ERR_BAD_RESPONSE)
  }
  return { status: receipt.status }
}

export function setProductionVersion(modelId: number, versionId: number): Promise<{ production_version_id: number }> {
  return request.post(`/models/${modelId}/versions/${versionId}/production`, undefined, { silentError: true })
}

export function offlineModelVersion(modelId: number, versionId: number): Promise<{ production_version_id: number | null }> {
  return request.post(`/models/${modelId}/versions/${versionId}/offline`, undefined, { silentError: true })
}

export function restoreModelVersion(modelId: number, versionId: number): Promise<{ production_version_id: number }> {
  return request.post(`/models/${modelId}/versions/${versionId}/restore`, undefined, { silentError: true })
}
