import request from '@/utils/request'
import type { ModelListData, ModelListParams, ModelMetadataUpdate, ModelUploadResult } from '@/types/model'

export function getModelList(params: ModelListParams): Promise<ModelListData> {
  return request.get<ModelListData>('/models/list', { params })
}

export function updateModel(id: number, metadata: ModelMetadataUpdate): Promise<null> {
  return request.put<null>(`/models/${id}`, metadata)
}

export function uploadModelPackage(data: FormData): Promise<ModelUploadResult> {
  return request.post<ModelUploadResult>('/models/upload', data, { timeout: 600000, silentError: true })
}
