import request from '@/utils/http/request'
import type { SegmentPayload, SegmentResult } from '@/types/identification/segment'

export function segmentImage(data: SegmentPayload): Promise<SegmentResult> {
  return request.post<SegmentResult>('/segment', data, {
    timeout: 300000,
    silentError: true,
  })
}
