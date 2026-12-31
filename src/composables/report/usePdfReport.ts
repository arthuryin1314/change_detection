import { computed, readonly, shallowRef } from 'vue'
import type { PdfReportItem, PdfReportQuery, PdfReportRequest } from '@/types/change/pdfReport'
import { pdfReportFailureMessage } from '@/utils/change/pdfReport'
import { getRequestError } from '@/utils/http/apiError'

interface PdfReportApi {
  find(query: PdfReportQuery, signal: AbortSignal): Promise<PdfReportItem | null>
  get(id: number, signal: AbortSignal): Promise<PdfReportItem>
  submit(query: PdfReportRequest): Promise<PdfReportItem>
  preview(id: number, signal: AbortSignal): Promise<Blob>
  download(id: number, signal: AbortSignal): Promise<string>
}

interface ReportSelection {
  query: PdfReportQuery
  reportId?: number
  controller: AbortController
}

const queryFailed = '暂时无法查询 PDF 报告，请重新查询。'
const submitUnknown = '暂时无法确认 PDF 导出是否受理，请先重新查询。'

export function usePdfReport(api: PdfReportApi) {
  const item = shallowRef<PdfReportItem | null>(null)
  const error = shallowRef<string | null>(null)
  const loading = shallowRef(false)
  const checked = shallowRef(false)
  const action = shallowRef<'submit' | 'preview' | 'download' | null>(null)
  const previewUrl = shallowRef<string | null>(null)
  const canSubmit = computed(() => checked.value && !loading.value && action.value === null
    && (item.value === null || item.value.status === 'failed' || item.value.status === 'expired'))
  const canRead = computed(() => checked.value && action.value === null && item.value?.status === 'ready')
  let selection: ReportSelection | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  function closePreview(): void {
    if (previewUrl.value !== null) URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = null
  }

  function close(): void {
    clearTimeout(timer)
    selection?.controller.abort()
    selection = null
    item.value = null
    error.value = null
    checked.value = false
    loading.value = false
    action.value = null
    closePreview()
  }

  function planRefresh(retry = false): void {
    clearTimeout(timer)
    const current = item.value
    if (current === null) return
    if (current.status === 'queued' || current.status === 'running') {
      timer = setTimeout(() => { void refresh() }, retry ? 5000 : 1000)
    } else if (current.status === 'ready' && current.expires_at !== null) {
      const remaining = Date.parse(current.expires_at) - Date.now()
      if (remaining > 0) timer = setTimeout(() => { void refresh() }, remaining)
    }
  }

  async function refresh(): Promise<void> {
    const current = selection
    if (current === null || loading.value || action.value === 'submit') return
    clearTimeout(timer)
    loading.value = true
    let retry = false
    try {
      const signal = current.controller.signal
      let result: PdfReportItem | null = current.reportId === undefined
        ? await api.find(current.query, signal)
        : await api.get(current.reportId, signal)
      // A message refers to the original operation. Follow a newer explicit retry of that report.
      if (selection === current && current.reportId !== undefined
        && (result?.status === 'failed' || result?.status === 'expired')) {
        const previous = result
        try {
          const latest = await api.find(current.query, signal)
          if (latest !== null && latest.id > previous.id) {
            result = latest
            current.reportId = latest.id
          }
        } catch (cause) {
          const failure = getRequestError(cause, queryFailed)
          // A newer export can be blocked by source conditions. The original operation is still readable.
          if (failure.kind !== 'business' || failure.status !== 409) throw cause
        }
      }
      if (selection !== current) return
      if (result?.status !== 'ready' || result.id !== item.value?.id) closePreview()
      item.value = result
      checked.value = true
      error.value = null
    } catch (cause) {
      if (selection !== current) return
      const failure = getRequestError(cause, queryFailed, 'report-preview')
      if (failure.kind === 'cancelled' || failure.notified) return
      checked.value = false
      error.value = pdfReportFailureMessage(failure, current.query.source)
      if (failure.status === 403 || failure.status === 404 || failure.status === 410) {
        item.value = null
        closePreview()
      }
      retry = true
    } finally {
      if (selection === current) {
        loading.value = false
        planRefresh(retry)
      }
    }
  }

  function open(query: PdfReportQuery, reportId?: number): Promise<void> {
    close()
    selection = { query, reportId, controller: new AbortController() }
    return refresh()
  }

  async function submit(): Promise<PdfReportItem | null> {
    const current = selection
    if (current === null || !canSubmit.value) return null
    const previous = item.value
    action.value = 'submit'
    error.value = null
    try {
      const result = await api.submit({
        ...current.query,
        ...(previous === null ? {} : { retry_export_id: previous.id }),
      })
      if (selection === current) {
        item.value = result
        if (current.reportId !== undefined) current.reportId = result.id
      }
      return result
    } catch (cause) {
      if (selection === current) {
        const failure = getRequestError(cause, submitUnknown)
        if (failure.kind !== 'cancelled' && !failure.notified) {
          const confirmed = failure.kind === 'business'
          error.value = confirmed ? pdfReportFailureMessage(failure, current.query.source) : submitUnknown
          checked.value = confirmed
        }
      }
      return null
    } finally {
      if (selection === current) {
        action.value = null
        planRefresh()
      }
    }
  }

  async function read(kind: 'preview' | 'download'): Promise<void> {
    const current = selection
    const report = item.value
    if (current === null || report === null || !canRead.value) return
    action.value = kind
    error.value = null
    try {
      if (kind === 'preview') {
        const file = await api.preview(report.id, current.controller.signal)
        if (selection === current && item.value?.id === report.id && canReadItem()) {
          closePreview()
          previewUrl.value = URL.createObjectURL(file)
        }
      } else {
        const url = await api.download(report.id, current.controller.signal)
        if (selection === current && item.value?.id === report.id && canReadItem()) {
          const anchor = document.createElement('a')
          anchor.href = url
          anchor.click()
        }
      }
    } catch (cause) {
      if (selection !== current) return
      const failure = getRequestError(cause, '暂时无法打开 PDF，请稍后重试。', kind === 'preview' ? 'report-preview' : 'download')
      if (failure.kind === 'cancelled' || failure.notified) return
      if (failure.status === 403 || failure.status === 404 || failure.status === 410 || failure.status === 409) {
        checked.value = false
        closePreview()
        await refresh()
        if (selection !== current || item.value?.status !== 'ready') return
      }
      error.value = failure.message
    } finally {
      if (selection === current) action.value = null
    }
  }

  function canReadItem(): boolean {
    return checked.value && item.value?.status === 'ready'
  }

  return {
    item: readonly(item), error: readonly(error), action: readonly(action), loading: readonly(loading),
    previewUrl: readonly(previewUrl), canRead, canSubmit,
    open, close, refresh, submit, read, closePreview,
  }
}
