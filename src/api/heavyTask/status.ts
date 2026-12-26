import type { HeavyTaskStatus, HeavyTaskStatusHandler } from '@/types/heavyTask/status'
import request from '@/utils/http/request'

const pollIntervalMs = 400

export function heavyTaskHeaders(taskId?: string): Record<string, string> | undefined {
  if (taskId !== undefined) return { 'X-Heavy-Task-Id': taskId }
}

function createTaskId(): string {
  // getRandomValues is also available over the development site's plain HTTP connection.
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-')
}

async function readStatus(taskId: string, signal: AbortSignal): Promise<HeavyTaskStatus | null> {
  const data = await request.get<unknown>(`/heavy-tasks/${taskId}`, {
    signal, silentError: true, timeout: 3000,
  })
  if (data === null || typeof data !== 'object' || !('state' in data) || !('reason' in data)) return null
  const { state, reason } = data
  if (state !== 'waiting' && state !== 'running') return null
  if (reason !== 'upload' && reason !== 'disk' && reason !== 'cpu') return null
  return { state, reason }
}

export async function trackHeavyTask<T>(
  operation: (taskId: string) => Promise<T>,
  onStatus?: HeavyTaskStatusHandler,
  signal?: AbortSignal,
): Promise<T> {
  const taskId = createTaskId()
  if (onStatus === undefined) return operation(taskId)

  const controller = new AbortController()
  const statusSignal = signal === undefined ? controller.signal : AbortSignal.any([signal, controller.signal])
  const poll = async (): Promise<void> => {
    if (statusSignal.aborted) return
    let status: HeavyTaskStatus | null = null
    try {
      status = await readStatus(taskId, statusSignal)
    } catch {
      // Treat unavailable status as unknown and let the original request decide the outcome.
    }
    if (statusSignal.aborted) return
    onStatus(status)
    timer = setTimeout(poll, pollIntervalMs)
  }

  let timer = setTimeout(poll, pollIntervalMs)
  try {
    return await operation(taskId)
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
}
