import request from '@/utils/request'
import type { SegmentPayload, SegmentResult } from '@/types/segment'

export function segmentImage(data: SegmentPayload): Promise<SegmentResult> {
  return request.post<SegmentResult>('/segment', data, {
    timeout: 300000,
    silentError: true,
  })
}
