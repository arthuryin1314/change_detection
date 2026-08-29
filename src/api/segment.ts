import request from '@/utils/request'
import type { ApiResponse } from '@/types/common'
import type { SegmentPayload, SegmentResult } from '@/types/segment'

export function segmentImage(data: SegmentPayload) {
  return request<ApiResponse<SegmentResult>>({
    url: '/segment',
    method: 'post',
    data,
    timeout: 300000,
  })
}
