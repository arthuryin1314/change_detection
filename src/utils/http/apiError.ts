import { isAxiosError } from 'axios'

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
