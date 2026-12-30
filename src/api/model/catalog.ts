import { AxiosError } from 'axios'
import type { AxiosRequestConfig } from 'axios'
import request from '@/utils/http/request'
import { isRecord } from '@/utils/http/apiError'
import type { ManagedModelVersionSummary, ModelBuildDiagnostics, ModelListData, ModelListParams, ModelMetadataUpdate, ModelUploadReceiptTarget, ModelUploadResult, ModelVersionStatus, ModelVersionSummary } from '@/types/model/catalog'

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

export function getModelVersions(modelId: number): Promise<{ production_version_id: number | null; items: (ModelVersionSummary | ManagedModelVersionSummary)[] }> {
  return request.get(`/models/${modelId}/versions`, { silentError: true })
}

export function getModelBuildDiagnostics(modelId: number, versionId: number): Promise<ModelBuildDiagnostics> {
  return request.get(`/models/${modelId}/versions/${versionId}/diagnostics`, { silentError: true })
}

export function retryModelValidation(modelId: number, versionId: number): Promise<{ status: 'UPLOADING' }> {
  return request.post(`/models/${modelId}/versions/${versionId}/retry`, undefined, { silentError: true })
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
