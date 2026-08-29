import request from '@/utils/request'
import type { ApiResponse } from '@/types/common'
import type { ModelListData, ModelListParams, ModelRecord } from '@/types/model'

export function uploadModel(data: FormData) {
  return request<ApiResponse<ModelRecord>>({
    url: '/models/upload',
    method: 'post',
    data
  })
}

export function getModelList(params: ModelListParams) {
  return request<ApiResponse<ModelListData>>({
    url: '/models/list',
    method: 'get',
    params
  })
}

export function updateModel(id: number, formData: FormData) {
  return request<ApiResponse>({
    url: `/models/${id}`,
    method: 'put',
    data: formData
  })
}

export function deleteModel(id: number) {
  return request<ApiResponse>({
    url: `/models/${id}`,
    method: 'delete'
  })
}
