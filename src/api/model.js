import request from '@/utils/request'

export function uploadModel(data) {
  return request({
    url: '/models/upload',
    method: 'post',
    data
  })
}

export function getModelList(params) {
  return request({
    url: '/models/list',
    method: 'get',
    params
  })
}

export function updateModel(id, formData) {
  return request({
    url: `/models/${id}`,
    method: 'put',
    data: formData
  })
}

export function deleteModel(id) {
  return request({
    url: `/models/${id}`,
    method: 'delete'
  })
}
