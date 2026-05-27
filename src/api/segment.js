import request from '@/utils/request'

export function segmentImage(data) {
  return request({
    url: '/segment',
    method: 'post',
    data,
    timeout: 300000,
  })
}
