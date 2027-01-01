import { AxiosError } from 'axios'
import request from '@/utils/http/request'
import { EXPORT_DOWNLOAD_TIMEOUT_MS } from './exportDownloadTimeout'
import { isRecord } from '@/utils/http/apiError'
import {
  vectorExportFormats, vectorExportSources, vectorExportStatuses,
  type VectorExportItem, type VectorExportRequest,
} from '@/types/result/vectorExport'

const path = '/exports'
const vectorPath = `${path}/vector`
const options = { timeout: 10000, silentError: true }

export function isVectorExportItem(value: unknown): value is VectorExportItem {
  return isRecord(value) && typeof value.id === 'number' && Number.isSafeInteger(value.id) && value.id > 0
    && vectorExportSources.some(source => source === value.source)
    && typeof value.result_id === 'string' && value.result_id.length > 0
    && vectorExportFormats.some(format => format === value.format)
    && vectorExportStatuses.some(status => status === value.status)
    && (value.expires_at === null || typeof value.expires_at === 'string' && Number.isFinite(Date.parse(value.expires_at)))
    && (value.size_bytes === null || typeof value.size_bytes === 'number' && Number.isSafeInteger(value.size_bytes) && value.size_bytes >= 0)
    && (value.reason === null || typeof value.reason === 'string')
}

function invalidResponse(): AxiosError {
  return new AxiosError('暂时无法读取矢量导出状态，请重新查询。', AxiosError.ERR_BAD_RESPONSE)
}

function readExport(value: unknown, query: VectorExportRequest): VectorExportItem {
  if (!isVectorExportItem(value) || value.source !== query.source
    || value.result_id !== query.result_id || value.format !== query.format) throw invalidResponse()
  return value
}

export async function findVectorExport(query: VectorExportRequest, signal: AbortSignal): Promise<VectorExportItem | null> {
  const data: unknown = await request.get(vectorPath, { ...options, params: query, signal })
  return data === null ? null : readExport(data, query)
}

export async function getVectorExport(id: number): Promise<VectorExportItem> {
  const data: unknown = await request.get(`${path}/${id}`, options)
  if (!isVectorExportItem(data) || data.id !== id) throw invalidResponse()
  return data
}

export async function submitVectorExport(query: VectorExportRequest): Promise<{ item: VectorExportItem; created: boolean }> {
  const data: unknown = await request.post(vectorPath, query, options)
  if (!isRecord(data) || typeof data.created !== 'boolean') throw invalidResponse()
  return { item: readExport(data, query), created: data.created }
}

export async function authorizeVectorDownload(id: number): Promise<string> {
  const data: unknown = await request.post(`${path}/${id}/download`, undefined, {
    timeout: EXPORT_DOWNLOAD_TIMEOUT_MS, silentError: true, withCredentials: true, readOnly: true, errorSource: 'download',
  })
  const prefix = `/api${path}/${id}/download/file/`
  if (!isRecord(data) || typeof data.url !== 'string' || !data.url.startsWith(prefix)
    || !/^[A-Za-z0-9_-]+$/.test(data.url.slice(prefix.length))) throw invalidResponse()
  return data.url
}
