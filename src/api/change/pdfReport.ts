import { AxiosError } from 'axios'
import request from '@/utils/http/request'
import { isRecord } from '@/utils/http/apiError'
import { pdfReportOperations, pdfReportSources, pdfReportStatuses, type PdfReportItem, type PdfReportQuery, type PdfReportRequest } from '@/types/change/pdfReport'

const path = '/exports/pdf'
const options = { timeout: 10000, silentError: true }

function positiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function nullableText(value: unknown): boolean {
  return value === null || typeof value === 'string'
}

function nullableDate(value: unknown): boolean {
  return value === null || typeof value === 'string' && Number.isFinite(Date.parse(value))
}

export function isPdfReportItem(value: unknown): value is PdfReportItem {
  return isRecord(value) && positiveId(value.id) && positiveId(value.task_id)
    && pdfReportSources.some(source => source === value.source)
    && typeof value.result_id === 'string' && value.result_id.length > 0
    && (value.unit === 'ha' || value.unit === 'm2' || value.unit === 'km2')
    && pdfReportStatuses.some(status => status === value.status)
    && pdfReportOperations.some(operation => operation === value.operation)
    && (value.base_export_id === null || positiveId(value.base_export_id))
    && nullableText(value.snapshot_revision) && nullableText(value.materials_revision)
    && typeof value.can_rebuild === 'boolean'
    && typeof value.phase === 'string'
    && typeof value.progress === 'number' && Number.isFinite(value.progress) && value.progress >= 0 && value.progress <= 100
    && nullableText(value.reason) && nullableDate(value.expires_at) && nullableDate(value.generated_at)
    && (value.size_bytes === null || typeof value.size_bytes === 'number' && Number.isSafeInteger(value.size_bytes) && value.size_bytes >= 0)
    && Array.isArray(value.material_changes) && value.material_changes.every(change => isRecord(change)
      && (change.period === 'before' || change.period === 'after') && typeof change.field === 'string'
      && typeof change.label === 'string' && nullableText(change.before) && nullableText(change.after))
}

function invalidResponse(): AxiosError {
  return new AxiosError('暂时无法读取 PDF 报告状态，请重新查询。', AxiosError.ERR_BAD_RESPONSE)
}

function readReport(value: unknown, query: PdfReportQuery): PdfReportItem {
  if (!isPdfReportItem(value) || value.source !== query.source || value.result_id !== query.result_id
    || value.unit !== query.unit) throw invalidResponse()
  return value
}

export const pdfReportApi = {
  async list(query: PdfReportQuery, signal: AbortSignal): Promise<PdfReportItem[]> {
    const config = { ...options, params: query, signal, readOnly: true }
    const data: unknown = await request.get(`${path}/versions`, config)
    if (!Array.isArray(data)) throw invalidResponse()
    if (data.length > 0) return data.map(item => readReport(item, query))
    // The first-report lookup also checks whether the source is ready to export.
    const first: unknown = await request.get(path, config)
    return first === null ? [] : [readReport(first, query)]
  },

  async get(id: number, signal: AbortSignal): Promise<PdfReportItem> {
    const data: unknown = await request.get(`${path}/${id}`, { ...options, signal, readOnly: true })
    if (!isPdfReportItem(data) || data.id !== id) throw invalidResponse()
    return data
  },

  async submit(query: PdfReportRequest): Promise<PdfReportItem> {
    const data: unknown = await request.post(path, query, { ...options, timeout: 120000 })
    if (!isRecord(data) || typeof data.created !== 'boolean') throw invalidResponse()
    return readReport(data, query)
  },

  preview(id: number, signal: AbortSignal): Promise<Blob> {
    return request.get(`${path}/${id}/preview`, {
      signal, timeout: 60000, responseType: 'blob', fileFormat: 'pdf',
      errorSource: 'report-preview', silentError: true,
    })
  },

  async download(id: number, signal: AbortSignal): Promise<string> {
    const data: unknown = await request.post(`${path}/${id}/download`, undefined, {
      ...options, signal, withCredentials: true, readOnly: true, errorSource: 'download',
    })
    const prefix = `/api${path}/${id}/download/file/`
    if (!isRecord(data) || typeof data.url !== 'string' || !data.url.startsWith(prefix)
      || !/^[A-Za-z0-9_-]+$/.test(data.url.slice(prefix.length))) throw invalidResponse()
    return data.url
  },
}
