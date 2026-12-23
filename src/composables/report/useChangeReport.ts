import { computed, getCurrentInstance, onBeforeUnmount, shallowRef, readonly } from 'vue'
import { downloadBlob } from '@/utils/file/download'
import { getDownloadError } from '@/utils/http/apiError'
import type { AreaUnit as ChangeReportUnit } from '@/types/common'

export type ChangeReportStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface ChangeReportApi<Id extends number | string = number> {
  getReport(resultId: Id, unit: ChangeReportUnit, signal: AbortSignal): Promise<Blob>
}

export interface ChangeReportOptions<Id extends number | string = number> {
  api: ChangeReportApi<Id>
}

const reportPeriods = new Map([['before', '第一期'], ['after', '第二期']])
const reportResources = new Map([
  ['classification', '分类结果'],
  ['image', '源影像记录'],
  ['original', '原始影像'],
  ['mask', '分类图或有效像元掩膜'],
  ['area', '面积统计'],
])

function describeMissingResources(items: unknown[]): string[] {
  const details: string[] = []
  for (const item of items) {
    if (typeof item !== 'object' || item === null || !('resource' in item)) continue
    if (typeof item.resource !== 'string') continue
    if (item.resource === 'transition_artifact') {
      details.push('转移结果图或图例')
    } else if ('period' in item && typeof item.period === 'string') {
      const period = reportPeriods.get(item.period)
      const resource = reportResources.get(item.resource)
      if (period !== undefined && resource !== undefined) details.push(`${period}${resource}`)
    }
  }
  return details
}

export function useChangeReport<Id extends number | string>(options: ChangeReportOptions<Id>) {
  const api = options.api
  const status = shallowRef<ChangeReportStatus>('idle')
  const error = shallowRef<string | null>(null)
  const blob = shallowRef<Blob | null>(null)
  const blobUrl = shallowRef<string | null>(null)
  const resultId = shallowRef<Id | null>(null)
  const unit = shallowRef<ChangeReportUnit | null>(null)
  let sequence = 0
  let controller: AbortController | null = null
  let pending: Promise<void> | null = null

  function release(): void {
    if (blobUrl.value !== null) {
      URL.revokeObjectURL(blobUrl.value)
      blobUrl.value = null
    }
    blob.value = null
  }

  function cancel(): void {
    sequence += 1
    if (controller !== null) controller.abort()
    controller = null
    pending = null
  }

  async function open(nextResultId: Id, nextUnit: ChangeReportUnit): Promise<void> {
    const sameRequest = resultId.value === nextResultId && unit.value === nextUnit
    if (status.value === 'loading' && sameRequest && pending !== null) return pending
    if (status.value === 'ready' && sameRequest) return

    cancel()
    const currentSequence = sequence
    controller = new AbortController()
    resultId.value = nextResultId
    unit.value = nextUnit
    status.value = 'loading'
    error.value = null
    release()
    const request = api.getReport(nextResultId, nextUnit, controller.signal)
      .then(data => {
        if (currentSequence !== sequence) return
        const pdf = data.type === 'application/pdf' ? data : new Blob([data], { type: 'application/pdf' })
        blob.value = pdf
        blobUrl.value = URL.createObjectURL(pdf)
        status.value = 'ready'
      })
      .catch(async cause => {
        if (currentSequence !== sequence) return
        const failure = await getDownloadError(cause, '生成 PDF 报告失败', '生成 PDF 报告超时，请稍后重试', 'preview')
        if (currentSequence !== sequence) return
        if (failure === null) {
          status.value = 'idle'
          return
        }
        const details = describeMissingResources(failure.data?.missing_items ?? [])
        if (details.length > 0 || failure.data?.error_code === 'REPORT_ITEMS_MISSING') {
          const saved = failure.data?.status === 'SUCCEEDED' ? '检测结果已保存。' : ''
          const items = details.length > 0 ? `（${details.join('、')}）` : ''
          error.value = `${saved}${failure.message}${items}。请关闭预览，在检测结果中检查这些内容。若仍缺少，请联系开发人员。`
        } else {
          error.value = failure.message
        }
        status.value = 'error'
      })
      .finally(() => {
        if (currentSequence === sequence) {
          controller = null
          pending = null
        }
      })
    pending = request
    return request
  }

  function retry(): Promise<void> {
    if (resultId.value === null || unit.value === null) return Promise.resolve()
    return open(resultId.value, unit.value)
  }

  function close(): void {
    cancel()
    status.value = 'idle'
    error.value = null
    resultId.value = null
    unit.value = null
    release()
  }

  function download(filename: string): void {
    if (blob.value !== null) downloadBlob(blob.value, filename)
  }

  function destroy(): void {
    close()
  }

  if (getCurrentInstance() !== null) onBeforeUnmount(destroy)

  return {
    status: readonly(status),
    error: readonly(error),
    blob: readonly(blob),
    blobUrl: readonly(blobUrl),
    resultId: readonly(resultId),
    unit: readonly(unit),
    isLoading: computed(() => status.value === 'loading'),
    open,
    retry,
    close,
    download,
    destroy,
  }
}

