import { AxiosError, isAxiosError, isCancel } from 'axios'

export interface ApiErrorPayload {
  code?: number
  message?: string
  detail?: string | Array<{ msg?: string }>
  data?: unknown
}

export interface ApiErrorDetails {
  error_code?: string
  reason_code?: string
  field?: string
  missing_items?: unknown[]
  status?: string
  raster_status?: string
  retryable?: boolean
  auto_retry?: boolean
  resubmission_allowed?: boolean
  request_id?: string
  trace_id?: string
  actions?: string[]
}

export type RequestErrorSource = 'request' | 'upload' | 'map' | 'image-preview' | 'report-preview' | 'download'

type RequestErrorKind = 'cancelled' | 'session-expired' | 'network' | 'timeout' | 'business'
  | 'server' | 'gateway' | 'invalid-response' | 'unknown'

interface RequestFailure {
  kind: RequestErrorKind
  message: string
  notified: boolean
  status?: number
  data?: ApiErrorDetails
  publicReason?: string
}

const notifiedErrors = new WeakSet<object>()
const internalErrorMessage = '系统出现故障，请联系开发人员'
const unconfirmedWriteMessage = '暂时无法确认操作是否成功。请先核对结果，避免重复提交。'

const permissionMessages = {
  request: '当前账号无权执行此操作',
  upload: '当前账号没有上传权限',
  map: '当前账号无权加载这张地图',
  'image-preview': '当前账号无权查看这张原图',
  'report-preview': '当前账号无权预览这份报告',
  download: '当前账号无权下载这个文件',
}

const fileMessages = {
  map: '地图暂时无法显示，请稍后重新加载',
  'image-preview': '这张原图暂时打不开，请稍后重新打开预览',
  'report-preview': '报告暂时打不开，请稍后点“重试”',
  download: '这次没有下载成功，请稍后重新下载',
}

const gatewayMessages = {
  ...fileMessages,
  request: '暂时查不到结果，请稍后重新查询',
  upload: '暂时无法确认上传是否成功。请保留当前页面，稍后核对上传结果，先不要重复上传',
}

export const invalidFileMessages = {
  ...fileMessages,
  request: '收到的文件无法打开，请稍后再试',
  upload: '暂时无法确认上传是否成功，请先核对上传结果，避免重复上传',
}

const incompleteFileOperation = {
  download: '系统暂时无法提供文件下载，请联系开发人员。',
  'image-preview': '系统暂时无法打开这张原图，请联系开发人员。',
  'report-preview': '系统暂时无法打开报告，请联系开发人员。',
  map: '系统暂时无法加载地图，请联系开发人员。',
}

// Only these server failures carry a public, operation-specific explanation.
const publicServerReasons = new Set([
  'REGISTER_INTERNAL_ERROR', 'PHONE_CHANGE_INTERNAL_ERROR', 'PASSWORD_RESET_VERIFICATION_INTERNAL_ERROR',
  'PASSWORD_RESET_INTERNAL_ERROR', 'ACCOUNT_CLOSURE_INTERNAL_ERROR', 'CLASSIFICATION_AREA_INTERNAL_ERROR',
  'IDENTIFICATION_VECTOR_EXPORT_INTERNAL_ERROR', 'CHANGE_ZIP_INTERNAL_ERROR',
])

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function readApiErrorEnvelope(payload: unknown) {
  if (!isRecord(payload)) return
  return {
    code: typeof payload.code === 'number' ? payload.code : undefined,
    data: isRecord(payload.data) ? payload.data : undefined,
  }
}

function errorDetails(value: Record<string, unknown>): ApiErrorDetails {
  return {
    error_code: typeof value.error_code === 'string' ? value.error_code : undefined,
    reason_code: typeof value.reason_code === 'string' ? value.reason_code : undefined,
    field: typeof value.field === 'string' ? value.field : undefined,
    missing_items: Array.isArray(value.missing_items) ? value.missing_items : undefined,
    status: typeof value.status === 'string' ? value.status : undefined,
    raster_status: typeof value.raster_status === 'string' ? value.raster_status : undefined,
    retryable: typeof value.retryable === 'boolean' ? value.retryable : undefined,
    auto_retry: typeof value.auto_retry === 'boolean' ? value.auto_retry : undefined,
    resubmission_allowed: typeof value.resubmission_allowed === 'boolean' ? value.resubmission_allowed : undefined,
    request_id: typeof value.request_id === 'string' ? value.request_id : undefined,
    trace_id: typeof value.trace_id === 'string' ? value.trace_id : undefined,
    actions: Array.isArray(value.actions) ? value.actions.filter((action): action is string => typeof action === 'string') : undefined,
  }
}

export function getPublicErrorMessage(value: unknown): string | undefined {
  if (typeof value !== 'string') return
  const message = value.trim()
  if (message.length > 400 || !/\p{Script=Han}/u.test(message)) return
  if (/[\r\n<]|Traceback|stack trace|Docker image|sha256:|[a-z]:\\|(?:\/(?:[\w.-]+\/)+[\w.-]+)|^[[{]/iu.test(message)) return
  return message
}

function responseMessage(payload: unknown): string | undefined {
  if (!isRecord(payload)) return
  const detail = Array.isArray(payload.detail) ? payload.detail[0]?.msg : payload.detail
  return getPublicErrorMessage(payload.message) ?? getPublicErrorMessage(detail)
}

export function isWriteOutcomeUnconfirmed(failure: RequestFailure): boolean {
  return ['network', 'timeout', 'gateway', 'invalid-response', 'server'].includes(failure.kind)
    || failure.data?.status === 'UNCONFIRMED'
}

export function markRequestErrorNotified(error: object): void {
  notifiedErrors.add(error)
}

function businessFallback(status: number, source: RequestErrorSource, fallback: string): string {
  if (status === 403) return permissionMessages[source]
  if ((status === 404 || status === 409) && source !== 'request' && source !== 'upload') return gatewayMessages[source]
  if (status === 422 || status === 400) return '请核对必填项和填写格式后再提交'
  if (status === 429) return '操作过于频繁，请稍后再试'
  return fallback
}

export function getRequestError(
  error: unknown,
  fallback?: string,
  source?: RequestErrorSource,
): RequestFailure {
  const notified = isRecord(error) && notifiedErrors.has(error)
  const httpError = isAxiosError(error) ? error : undefined
  const requestSource = source ?? httpError?.config?.errorSource ?? 'request'
  const defaultMessage = fallback ?? (requestSource === 'request' ? '暂时无法完成操作，请稍后再试'
    : requestSource === 'upload' ? '上传失败，请稍后重新上传' : gatewayMessages[requestSource])
  if (isCancel(error) || httpError?.code === AxiosError.ERR_CANCELED ||
      (error instanceof Error && error.name === 'AbortError')) {
    return { kind: 'cancelled', message: '', notified }
  }
  if (!httpError) {
    const message = error instanceof Error ? getPublicErrorMessage(error.message) : undefined
    return { kind: 'unknown', message: message ?? defaultMessage, notified }
  }

  const payload: unknown = httpError.response?.data
  const httpStatus = httpError.response?.status
  const envelope = readApiErrorEnvelope(payload)
  const envelopeStatus = envelope?.code
  const data = envelope?.data === undefined ? undefined : errorDetails(envelope.data)
  const status = httpStatus !== undefined && httpStatus < 300 && envelopeStatus !== undefined &&
    envelopeStatus >= 400 && envelopeStatus < 600
    ? envelopeStatus
    : httpStatus
  const result = { status, data, notified }
  const method = httpError.config?.method
  const isWrite = !httpError.config?.readOnly && (method === 'post' || method === 'put' || method === 'patch' || method === 'delete')
  const publicReason = responseMessage(payload)
  const hasBusinessReason = envelopeStatus === status && publicReason !== undefined

  if (!httpError.config?.anonymous && (status === 401 || data?.error_code === 'AUTH_REQUIRED')) {
    return { ...result, kind: 'session-expired', message: '登录已过期，请重新登录' }
  }
  if (httpError.code === AxiosError.ERR_NETWORK || httpError.code === 'ECONNRESET') {
    const message = isWrite
      ? '网络连接中断，暂时无法确认操作是否成功。网络恢复后请先核对结果，避免重复提交。'
      : '网络连接失败，请检查网络后重新查询'
    return { ...result, kind: 'network', message }
  }
  if (httpError.code === AxiosError.ECONNABORTED || httpError.code === AxiosError.ETIMEDOUT ||
      (status === 504 && !data?.error_code && !hasBusinessReason)) {
    const message = isWrite ? unconfirmedWriteMessage : '查询超时，请稍后重新查询'
    return { ...result, kind: 'timeout', message }
  }
  const serverReason = status === 500 && envelopeStatus === 500 && data?.reason_code &&
    publicServerReasons.has(data.reason_code) ? publicReason : undefined
  if (serverReason || data?.error_code === 'INTERNAL_ERROR' || (status === 500 &&
      (publicReason === internalErrorMessage || (envelopeStatus === 500 && !data?.error_code)))) {
    if (requestSource === 'request' || requestSource === 'upload') {
      return { ...result, kind: 'server', publicReason: serverReason, message: serverReason ?? internalErrorMessage }
    }
    const saved = data?.status === 'SUCCEEDED' ? '结果已保存，' : ''
    return {
      ...result,
      kind: 'server',
      publicReason: serverReason,
      message: saved + (serverReason ? `${serverReason}。` : incompleteFileOperation[requestSource]),
    }
  }
  if ((status !== undefined && status >= 500 && !data?.error_code && !hasBusinessReason) ||
      (typeof payload === 'string' && payload.trimStart().startsWith('<'))) {
    const message = isWrite && requestSource === 'request'
      ? unconfirmedWriteMessage
      : gatewayMessages[requestSource]
    return { ...result, kind: 'gateway', message }
  }
  if (status !== undefined && status >= 400) {
    return {
      ...result,
      kind: 'business',
      publicReason,
      message: publicReason ?? businessFallback(status, requestSource, defaultMessage),
    }
  }
  if (httpError.code === AxiosError.ERR_BAD_RESPONSE) {
    const message = isWrite && httpError.response !== undefined
      ? unconfirmedWriteMessage
      : getPublicErrorMessage(httpError.message) ?? defaultMessage
    return { ...result, kind: 'invalid-response', message }
  }
  return { ...result, kind: 'unknown', message: defaultMessage }
}

export function getApiErrorMessage(error: unknown, fallback: string): string {
  return getRequestError(error, fallback).message || fallback
}

async function readErrorBlob(blob: Blob): Promise<unknown> {
  // Error envelopes are bounded, so a large file never has to be read again as text.
  if (blob.size > 64 * 1024) return
  const text = await blob.text()
  if (text.trimStart().startsWith('<')) return text
  if (!text.trimStart().startsWith('{')) return
  try {
    return JSON.parse(text) as unknown
  } catch {
    return
  }
}

export function parseRequestErrorBody(error: unknown): Promise<void> | undefined {
  if (!isAxiosError(error)) return
  const response = error.response
  if (!(response?.data instanceof Blob)) return
  return readErrorBlob(response.data).then(payload => { response.data = payload })
}

export async function getDownloadError(
  error: unknown,
  fallback: string,
  timeoutMessage = '下载超时，请稍后重新下载',
  source?: 'download' | 'report-preview' | 'image-preview' | 'map',
): Promise<{ message: string; data?: ApiErrorDetails } | null> {
  if ((isRecord(error) && notifiedErrors.has(error)) || isCancel(error)) return null
  await parseRequestErrorBody(error)
  const failure = getRequestError(error, fallback, source)
  if (failure.kind === 'cancelled' || failure.notified) return null
  return {
    message: failure.kind === 'timeout' ? timeoutMessage : failure.message,
    data: failure.data,
  }
}
