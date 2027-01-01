export const changeZipStatuses = ['queued', 'running', 'ready', 'failed', 'expired', 'unavailable'] as const
export type ChangeZipStatus = typeof changeZipStatuses[number]

export interface ChangeZipItem {
  id: number
  result_id: string
  status: ChangeZipStatus
  progress: number
  expires_at: string | null
  size_bytes: number | null
  reason: string | null
}
