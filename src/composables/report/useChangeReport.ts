import { computed, getCurrentInstance, onBeforeUnmount, shallowRef, readonly } from 'vue'
import { downloadBlob } from '@/utils/file/download'
import { isUnavailableBinaryRasterStatus } from '@/utils/change/binaryRasterStatus'
import { getRequestError, parseRequestErrorBody } from '@/utils/http/apiError'
import type { AreaUnit as ChangeReportUnit } from '@/types/common'
import type { HeavyTaskStatus, HeavyTaskStatusHandler } from '@/types/heavyTask/status'

export type ChangeReportStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface ChangeReportApi<Id extends number | string = number> {
  getReport(resultId: Id, unit: ChangeReportUnit, signal: AbortSignal, onStatus: HeavyTaskStatusHandler): Promise<Blob>
}

export interface ChangeReportOptions<Id extends number | string = number> {
  api: ChangeReportApi<Id>
}

const reportResources = new Map([
  ['classification', { label: '分类结果', needsSupport: true }],
  ['image', { label: '原影像记录', needsSupport: false }],
  ['original', { label: '原图', needsSupport: false }],
  ['mask', { label: '分类图或有效区域文件', needsSupport: true }],
  ['area', { label: '面积统计', needsSupport: false }],
  ['transition_artifact', { label: '变化图或图例', needsSupport: true }],
  ['raster', { label: '二值变化图文件', needsSupport: true }],
])
const reportUnavailable = '报告暂时打不开，请稍后点“重试”。'

function describeMissingResources(items: unknown[], binary: boolean): string {
  const visible: string[] = []
  const support: string[] = []
  for (const item of items) {
    if (typeof item !== 'object' || item === null || !('resource' in item)) continue
    if (typeof item.resource !== 'string') continue
    const resource = reportResources.get(item.resource)
    if (resource === undefined) continue
    let label = resource.label
    if ('period' in item) {
      if (item.period === 'before') label = `${binary ? '前期' : '变化前'}${label}`
      if (item.period === 'after') label = `${binary ? '后期' : '变化后'}${label}`
    }
    const details = resource.needsSupport ? support : visible
    details.push(label)
  }
  if (visible.length > 0 && support.length > 0) {
    return `报告暂时无法生成。请关闭预览，核对${visible.join('、')}。${support.join('、')}暂时不可用，请联系开发人员。`
  }
  if (visible.length > 0) return `报告暂时无法生成。请关闭预览，核对${visible.join('、')}是否可用。`
  if (support.length > 0) return `${support.join('、')}暂时不可用，无法生成报告。请联系开发人员。`
  return '报告资料不全，暂时无法生成报告。请联系开发人员核实。'
}

export function useChangeReport<Id extends number | string>(options: ChangeReportOptions<Id>) {
  const api = options.api
  const status = shallowRef<ChangeReportStatus>('idle')
  const taskStatus = shallowRef<HeavyTaskStatus | null>(null)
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
    taskStatus.value = null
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
    const request = api.getReport(nextResultId, nextUnit, controller.signal, update => {
      if (currentSequence === sequence) taskStatus.value = update
    })
      .then(data => {
        if (currentSequence !== sequence) return
        const pdf = data.type === 'application/pdf' ? data : new Blob([data], { type: 'application/pdf' })
        blob.value = pdf
        blobUrl.value = URL.createObjectURL(pdf)
        status.value = 'ready'
      })
      .catch(async cause => {
        if (currentSequence !== sequence) return
        await parseRequestErrorBody(cause)
        if (currentSequence !== sequence) return
        const failure = getRequestError(cause, reportUnavailable, 'report-preview')
        if (failure.kind === 'cancelled' || failure.notified) {
          status.value = 'idle'
          return
        }
        const data = failure.data
        const saved = data?.status === 'SUCCEEDED' ? '检测结果已保存。' : ''
        if (data?.error_code === 'REPORT_ITEMS_MISSING') {
          const binary = typeof nextResultId === 'string'
          const reason = failure.publicReason
          if (binary && isUnavailableBinaryRasterStatus(data.raster_status) && reason !== undefined) {
            error.value = `${saved}${reason.replace(/[。！]$/, '')}。请关闭预览后点“重新检查”。`
          } else {
            error.value = saved + describeMissingResources(data.missing_items ?? [], binary)
          }
        } else if (data?.error_code === 'RESOURCE_BUSY') {
          error.value = `${saved}暂时读不到分类图，报告还没生成。请稍后点“重试”。`
        } else if (failure.kind === 'gateway' || failure.kind === 'invalid-response') {
          error.value = saved + reportUnavailable
        } else if (failure.kind === 'timeout') {
          error.value = `${saved}生成报告超时，请稍后点“重试”。`
        } else {
          error.value = failure.message
        }
        status.value = 'error'
      })
      .finally(() => {
        if (currentSequence === sequence) {
          controller = null
          pending = null
          taskStatus.value = null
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
    taskStatus: readonly(taskStatus),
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

