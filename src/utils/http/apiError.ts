import { AxiosError, isAxiosError, isCancel } from 'axios'

export interface ApiErrorPayload {
  message?: string
  detail?: string | Array<{ msg?: string }>
}

export function getApiErrorResponseMessage(error: unknown): string | undefined {
  if (isAxiosError<ApiErrorPayload>(error)) {
    const data = error.response?.data
    if (typeof data?.message === 'string') return data.message
    if (typeof data?.detail === 'string') return data.detail
    if (Array.isArray(data?.detail) && typeof data.detail[0]?.msg === 'string') {
      return data.detail[0].msg
    }
  }
}

export function getApiErrorMessage(error: unknown, fallback: string): string {
  const message = getApiErrorResponseMessage(error)
  if (message !== undefined) return message
  return error instanceof Error && error.message ? error.message : fallback
}

export async function getDownloadError(
  error: unknown,
  fallback: string,
  timeoutMessage = '请求超时，请稍后重试',
): Promise<{ message: string; data?: unknown } | null> {
  if (isCancel(error)) return null
  if (!isAxiosError(error)) return { message: fallback }
  if (error.code === AxiosError.ERR_CANCELED) return null

  const status = error.response?.status
  if (status === 401 && error.config?.sessionVersion !== undefined) return null
  if (
    error.code === AxiosError.ECONNABORTED || error.code === AxiosError.ETIMEDOUT || status === 504
  ) {
    return { message: timeoutMessage }
  }
  if (error.code === AxiosError.ERR_NETWORK) return { message: '网络连接失败，请检查网络后重试' }

  const isServerError = status !== undefined && status >= 500
  let defaultMessage = fallback
  if (isServerError) defaultMessage = '服务暂时不可用，请稍后重试'
  if (status === 403) defaultMessage = '没有权限访问此文件'
  let payload: unknown = error.response?.data
  if (payload instanceof Blob) {
    try {
      payload = JSON.parse(await payload.text())
    } catch {
      return { message: defaultMessage }
    }
  }
  if (typeof payload !== 'object' || payload === null) return { message: defaultMessage }
  if (isServerError && (!('code' in payload) || payload.code !== status)) {
    return { message: defaultMessage }
  }
  const message = 'message' in payload && typeof payload.message === 'string'
    ? payload.message.trim()
    : ''
  const detail = status !== undefined && !isServerError && 'detail' in payload
    && typeof payload.detail === 'string'
    ? payload.detail.trim()
    : ''
  return {
    message: message || detail || defaultMessage,
    data: 'data' in payload ? payload.data : undefined,
  }
}
