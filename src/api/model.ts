import request from '@/utils/request'
import type { ModelListData, ModelListParams, ModelRecord } from '@/types/model'

export function uploadModel(data: FormData): Promise<ModelRecord> {
  return request.post<ModelRecord>('/models/upload', data)
}

export function getModelList(params: ModelListParams): Promise<ModelListData> {
  return request.get<ModelListData>('/models/list', { params })
}

export function updateModel(id: number, formData: FormData): Promise<null> {
  return request.put<null>(`/models/${id}`, formData)
}

export function deleteModel(id: number): Promise<null> {
  return request.delete<null>(`/models/${id}`)
}
