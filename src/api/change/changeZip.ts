import { AxiosError } from 'axios'
import { EXPORT_DOWNLOAD_TIMEOUT_MS } from '@/api/result/exportDownloadTimeout'
import { isRecord } from '@/utils/http/apiError'
import request from '@/utils/http/request'
import { changeZipStatuses, type ChangeZipItem } from '@/types/change/changeZip'

const path = '/exports/change-zip'
const options = { timeout: 10000, silentError: true }

export function isChangeZipItem(value: unknown): value is ChangeZipItem {
  return isRecord(value) && typeof value.id === 'number' && Number.isSafeInteger(value.id) && value.id > 0
    && typeof value.result_id === 'string' && /^[1-9]\d*$/.test(value.result_id)
    && changeZipStatuses.some(status => status === value.status)
    && typeof value.progress === 'number' && Number.isFinite(value.progress) && value.progress >= 0 && value.progress <= 100
    && (value.expires_at === null || typeof value.expires_at === 'string' && Number.isFinite(Date.parse(value.expires_at)))
    && (value.status !== 'ready' || value.expires_at !== null)
    && (value.size_bytes === null || typeof value.size_bytes === 'number' && Number.isSafeInteger(value.size_bytes) && value.size_bytes >= 0)
    && (value.reason === null || typeof value.reason === 'string')
}

function invalidResponse(): AxiosError {
  return new AxiosError('暂时无法读取 ZIP 打包状态，请重新查询。', AxiosError.ERR_BAD_RESPONSE)
}

function readItem(data: unknown, resultId: string): ChangeZipItem {
  if (!isChangeZipItem(data) || data.result_id !== resultId) throw invalidResponse()
  return data
}

export async function findChangeZip(resultId: string, signal?: AbortSignal): Promise<ChangeZipItem | null> {
  const data: unknown = await request.get(path, { ...options, params: { result_id: resultId }, signal })
  return data === null ? null : readItem(data, resultId)
}

export async function submitChangeZip(resultId: string): Promise<ChangeZipItem> {
  const data: unknown = await request.post(path, { result_id: resultId }, { ...options, timeout: EXPORT_DOWNLOAD_TIMEOUT_MS })
  return readItem(data, resultId)
}

export async function authorizeChangeZipDownload(id: number): Promise<string> {
  const data: unknown = await request.post(`${path}/${id}/download`, undefined, {
    ...options, timeout: EXPORT_DOWNLOAD_TIMEOUT_MS, withCredentials: true, readOnly: true, errorSource: 'download',
  })
  const prefix = `/api${path}/${id}/download/file/`
  if (!isRecord(data) || typeof data.url !== 'string' || !data.url.startsWith(prefix)
    || !/^[A-Za-z0-9_-]+$/.test(data.url.slice(prefix.length))) throw invalidResponse()
  return data.url
}
