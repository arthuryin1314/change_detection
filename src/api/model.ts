import request from '@/utils/request'
import type { ModelBuildDiagnostics, ModelListData, ModelListParams, ModelMetadataUpdate, ModelUploadResult, ModelVersionSummary } from '@/types/model'

export function getModelList(params: ModelListParams): Promise<ModelListData> {
  return request.get<ModelListData>('/models/list', { params })
}

export function updateModel(id: number, metadata: ModelMetadataUpdate): Promise<null> {
  return request.put<null>(`/models/${id}`, metadata)
}

export function deleteModel(id: number): Promise<{ cleanup_pending: boolean }> {
  return request.delete(`/models/${id}`, { silentError: true })
}

export function uploadModelPackage(data: FormData): Promise<ModelUploadResult> {
  return request.post<ModelUploadResult>('/models/upload', data, { timeout: 600000, silentError: true })
}

export function getModelVersions(modelId: number): Promise<{ items: ModelVersionSummary[] }> {
  return request.get(`/models/${modelId}/versions`, { silentError: true })
}

export function getModelBuildDiagnostics(modelId: number, versionId: number): Promise<ModelBuildDiagnostics> {
  return request.get(`/models/${modelId}/versions/${versionId}/diagnostics`, { silentError: true })
}

export function retryModelValidation(modelId: number, versionId: number): Promise<{ status: 'UPLOADING' }> {
  return request.post(`/models/${modelId}/versions/${versionId}/retry`, undefined, { silentError: true })
}
