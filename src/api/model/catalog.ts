import request from '@/utils/http/request'
import type { ModelBuildDiagnostics, ModelListData, ModelListParams, ModelMetadataUpdate, ModelUploadResult, ModelVersionSummary } from '@/types/model/catalog'

export function getModelList(params: ModelListParams): Promise<ModelListData> {
  return request.get<ModelListData>('/models/list', { params, silentError: true })
}

export function updateModel(id: number, metadata: ModelMetadataUpdate): Promise<null> {
  return request.put<null>(`/models/${id}`, metadata, { silentError: true })
}

export function deleteModel(id: number): Promise<{ cleanup_pending: boolean }> {
  return request.delete(`/models/${id}`, { silentError: true })
}

export function uploadModelPackage(data: FormData): Promise<ModelUploadResult> {
  return request.post<ModelUploadResult>('/models/upload', data, {
    timeout: 600000, silentError: true, errorSource: 'upload',
  })
}

export function getModelVersions(modelId: number): Promise<{ production_version_id: number | null; items: ModelVersionSummary[] }> {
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
