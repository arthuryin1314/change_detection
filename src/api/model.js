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