import type { ChangeResultDetail } from '@/types/change/classification'

type ResultDisplayMark = 'matrix-visible' | 'transition-map-visible'

export function markClassificationChangeVisible(event: ResultDisplayMark, result: ChangeResultDetail): void {
  performance.mark(`classification-change:${event}`, {
    detail: {
      requestId: result.request_id,
      resultId: result.result_id,
      ...(event === 'transition-map-visible' && result.mapping_attempt_id != null
        ? { mappingAttemptId: result.mapping_attempt_id } : {}),
    },
  })
}
