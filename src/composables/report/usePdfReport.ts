import { computed, readonly, shallowRef } from 'vue'
import type { PdfReportItem, PdfReportQuery, PdfReportRequest, PdfReportVersionChange } from '@/types/change/pdfReport'
import { pdfReportFailureMessage } from '@/utils/change/pdfReport'
import { getRequestError } from '@/utils/http/apiError'

interface PdfReportApi {
  list(query: PdfReportQuery, signal: AbortSignal): Promise<PdfReportItem[]>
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
  const versions = shallowRef<PdfReportItem[]>([])
  const selectedId = shallowRef<number | null>(null)
  const item = computed(() => versions.value.find(report => report.id === selectedId.value) ?? null)
  const lookupError = shallowRef<string | null>(null)
  const versionError = shallowRef<string | null>(null)
  const error = computed(() => lookupError.value ?? versionError.value)
  const loading = shallowRef(false)
  const checked = shallowRef(false)
  const action = shallowRef<'submit' | 'preview' | 'download' | null>(null)
  const previewUrl = shallowRef<string | null>(null)
  const canWrite = computed(() => checked.value && lookupError.value === null && !loading.value && action.value === null)
  const canSubmit = computed(() => canWrite.value
    && (versions.value.length === 0 || item.value?.status === 'failed' || item.value?.status === 'expired'))
  const canUpdate = computed(() => canWrite.value && item.value !== null && item.value.materials_revision !== null)
  const canRebuild = computed(() => canWrite.value && item.value?.can_rebuild === true)
  const canRead = computed(() => checked.value && action.value === null && item.value?.status === 'ready')
  let selection: ReportSelection | null = null
  let unconfirmed: { request: PdfReportRequest; sourceId: number | null } | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  function closePreview(): void {
    if (previewUrl.value !== null) URL.revokeObjectURL(previewUrl.value)
    previewUrl.value = null
  }

  function close(): void {
    clearTimeout(timer)
    selection?.controller.abort()
    selection = null
    versions.value = []
    selectedId.value = null
    lookupError.value = null
    versionError.value = null
    checked.value = false
    unconfirmed = null
    loading.value = false
    action.value = null
    closePreview()
  }

  function select(id: number): void {
    if (action.value !== null || !versions.value.some(report => report.id === id)) return
    if (id !== selectedId.value) {
      closePreview()
      selectedId.value = id
      versionError.value = null
    }
  }

  function planRefresh(retry = false): void {
    clearTimeout(timer)
    if (versions.value.some(report => report.status === 'queued' || report.status === 'running')) {
      timer = setTimeout(() => { void refresh(false) }, retry ? 5000 : 1000)
    } else {
      const now = Date.now()
      const upcoming = versions.value.flatMap(report => {
        if (report.status !== 'ready' || report.expires_at === null) return []
        const expiry = Date.parse(report.expires_at)
        return expiry > now ? [expiry - now] : []
      })
      if (upcoming.length > 0) timer = setTimeout(() => { void refresh(false) }, Math.min(...upcoming))
    }
  }

  async function refresh(clearVersionError = true): Promise<void> {
    const current = selection
    if (current === null || loading.value || action.value === 'submit') return
    clearTimeout(timer)
    loading.value = true
    let retry = false
    try {
      const signal = current.controller.signal
      const anchor = selectedId.value === null && current.reportId !== undefined
        ? await api.get(current.reportId, signal) : null
      if (selection !== current) return
      const results = await api.list(current.query, signal)
      if (selection !== current) return
      const previous = item.value
      if (anchor !== null && !results.some(report => report.id === anchor.id)) {
        versions.value = []
        closePreview()
        lookupError.value = '对应 PDF 报告已不可查看。'
        checked.value = false
        return
      }
      versions.value = results
      if (unconfirmed !== null && selectedId.value === unconfirmed.sourceId) {
        const accepted = acceptedReport(results, unconfirmed.request)
        if (accepted !== undefined) selectedId.value = accepted.id
      }
      if (selectedId.value === null) {
        // Opening a notification also follows explicit rebuilds of that version.
        selectedId.value = anchor === null
          ? (results[0]?.id ?? null)
          : (latestAttempt(results, anchor.id, true)?.id ?? anchor.id)
      }
      unconfirmed = null
      if (item.value?.status !== 'ready' || item.value.id !== previous?.id) closePreview()
      checked.value = true
      lookupError.value = null
      if (clearVersionError) versionError.value = null
    } catch (cause) {
      if (selection !== current) return
      const failure = getRequestError(cause, queryFailed, 'report-preview')
      if (failure.kind === 'cancelled' || failure.notified) return
      checked.value = false
      lookupError.value = pdfReportFailureMessage(failure, current.query.source)
      if (failure.status === 403 || failure.status === 404 || failure.status === 410) {
        versions.value = []
        selectedId.value = null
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

  async function submit(change?: PdfReportVersionChange): Promise<PdfReportItem | null> {
    const current = selection
    if (current === null) return null
    const previous = item.value
    if (change === undefined && !canSubmit.value) return null
    if (change !== undefined) {
      if (previous?.id !== change.base_export_id) return null
      if (change.operation === 'update' && (!canUpdate.value || previous.materials_revision !== change.materials_revision)) return null
      if (change.operation === 'rebuild' && !canRebuild.value) return null
    }
    const request: PdfReportRequest = {
      ...current.query,
      ...(change ?? (previous === null ? {} : { retry_export_id: previous.id })),
    }
    action.value = 'submit'
    versionError.value = null
    try {
      const result = await api.submit(request)
      if (selection === current) {
        versions.value = versions.value.some(version => version.id === result.id)
          ? versions.value.map(version => version.id === result.id ? result : version)
          : [result, ...versions.value]
        if (selectedId.value !== result.id || result.status !== 'ready') closePreview()
        selectedId.value = result.id
      }
      return result
    } catch (cause) {
      if (selection === current) {
        const failure = getRequestError(cause, submitUnknown)
        if (failure.kind !== 'cancelled' && !failure.notified) {
          const confirmed = failure.kind === 'business'
          if (!confirmed) unconfirmed = { request, sourceId: previous?.id ?? null }
          const needsLookup = !confirmed || failure.data?.error_code === 'REPORT_MATERIALS_CHANGED'
            || failure.data?.error_code === 'REPORT_MATERIALS_UNCHANGED'
          if (failure.status === 403 || failure.status === 404 || failure.status === 410) {
            checked.value = false
            closePreview()
          }
          const message = confirmed ? pdfReportFailureMessage(failure, current.query.source) : submitUnknown
          if (needsLookup || !checked.value) lookupError.value = message
          else versionError.value = message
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
    versionError.value = null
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
      versionError.value = failure.message
    } finally {
      if (selection === current) action.value = null
    }
  }

  function canReadItem(): boolean {
    return checked.value && item.value?.status === 'ready'
  }

  return {
    item, versions: readonly(versions), error, action: readonly(action), loading: readonly(loading),
    previewUrl: readonly(previewUrl), canRead, canSubmit, canUpdate, canRebuild,
    open, close, refresh, select, submit, read, closePreview,
  }
}

function attemptIds(versions: PdfReportItem[], anchors: number[], includeRebuilds = false): Set<number> {
  const following = new Set(anchors)
  // The API lists newest first. Visit parents before their attempts.
  for (const version of [...versions].reverse()) {
    if (version.base_export_id !== null && following.has(version.base_export_id)
      && (version.operation === 'retry' || version.operation === 'reexport'
        || (includeRebuilds && version.operation === 'rebuild'))) {
      following.add(version.id)
    }
  }
  return following
}

function latestAttempt(versions: PdfReportItem[], anchorId: number, includeRebuilds = false): PdfReportItem | undefined {
  const following = attemptIds(versions, [anchorId], includeRebuilds)
  return versions.find(version => following.has(version.id))
}

function acceptedReport(versions: PdfReportItem[], request: PdfReportRequest): PdfReportItem | undefined {
  if (request.operation === 'update') {
    const matching = versions.filter(version => version.snapshot_revision === request.materials_revision)
    const updates = matching.filter(version => version.operation === 'update').map(version => version.id)
    const updateAttempts = attemptIds(matching, updates)
    return matching.find(version => version.status === 'ready'
      || (updateAttempts.has(version.id) && (version.status === 'queued' || version.status === 'running')))
      ?? matching.find(version => updateAttempts.has(version.id))
  }
  if (request.operation === 'rebuild') {
    const rebuild = versions.find(version => version.operation === 'rebuild' && version.base_export_id === request.base_export_id)
    return rebuild === undefined ? undefined : latestAttempt(versions, rebuild.id)
  }
  if (request.retry_export_id === undefined) return versions.find(version => version.operation === 'initial')
  return latestAttempt(versions, request.retry_export_id)
}
