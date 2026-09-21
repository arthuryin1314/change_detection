import { computed, getCurrentInstance, onBeforeUnmount, shallowRef, readonly } from 'vue'
import { isAxiosError } from 'axios'
import { getApiErrorMessage } from '@/utils/apiError'
import type { ChangeReportUnit } from '@/api/changeResults'

export type ChangeReportStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface ChangeReportApi {
  getReport(resultId: number, unit: ChangeReportUnit, signal: AbortSignal): Promise<Blob>
}

export interface ChangeReportOptions {
  api: ChangeReportApi
}

async function parseBlobError(error: unknown): Promise<string | null> {
  if (!isAxiosError(error)) return null
  const response = error.response
  if (response === undefined || !(response.data instanceof Blob)) return null
  try {
    const payload = JSON.parse(await response.data.text()) as {
      message?: string
      data?: { missing_items?: Array<{ period?: string; resource?: string }> }
    }
    const message = payload.message
    const missingItems = payload.data && payload.data.missing_items
    if (missingItems !== undefined && missingItems.length > 0) {
      const details = missingItems.map(item => `${item.period || '未知周期'}：${item.resource || '报告资源'}`).join('、')
      return `${message || '报告生成失败'}（${details}）`
    }
    return message || null
  } catch {
    return null
  }
}

export function useChangeReport(options: ChangeReportOptions) {
  const api = options.api
  const status = shallowRef<ChangeReportStatus>('idle')
  const error = shallowRef<string | null>(null)
  const blob = shallowRef<Blob | null>(null)
  const blobUrl = shallowRef<string | null>(null)
  const resultId = shallowRef<number | null>(null)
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

  async function open(nextResultId: number, nextUnit: ChangeReportUnit): Promise<void> {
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
        if (isAxiosError(cause) && cause.code === 'ERR_CANCELED') return
        error.value = await parseBlobError(cause) || getApiErrorMessage(cause, '生成 PDF 报告失败')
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
    if (blobUrl.value === null) return
    const anchor = document.createElement('a')
    anchor.href = blobUrl.value
    anchor.download = filename
    anchor.click()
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

