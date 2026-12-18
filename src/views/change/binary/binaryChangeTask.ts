import { computed, onScopeDispose, shallowRef } from 'vue'
import { createBinaryChangeTask, getBinaryChangeTask } from '@/api/change/binary'
import type { BinaryChangeInput, BinaryChangeTask } from '@/types/change/binary'
import { getApiErrorMessage } from '@/utils/http/apiError'

const POLL_INTERVAL_MS = 2000

export function useBinaryChangeTask() {
  const task = shallowRef<BinaryChangeTask | null>(null)
  const submitting = shallowRef(false)
  const requestError = shallowRef<string | null>(null)
  const pending = computed(() => {
    const current = task.value
    return current !== null && (current.status === 'QUEUED' || current.status === 'RUNNING' || current.cleanup_pending)
  })
  const controller = new AbortController()
  const { signal } = controller
  let timer: ReturnType<typeof setTimeout> | undefined
  let refreshing = false

  function scheduleRefresh(): void {
    if (pending.value) timer = setTimeout(() => { void refresh() }, POLL_INTERVAL_MS)
  }

  async function refresh(): Promise<void> {
    const current = task.value
    if (current === null || !pending.value || refreshing || signal.aborted) return
    clearTimeout(timer)
    refreshing = true
    requestError.value = null
    try {
      const updated = await getBinaryChangeTask(current.task_id, signal)
      if (!signal.aborted) {
        task.value = updated
        scheduleRefresh()
      }
    } catch (error) {
      if (!signal.aborted) requestError.value = getApiErrorMessage(error, '未能刷新任务状态')
    } finally {
      refreshing = false
    }
  }

  function reset(): void {
    task.value = null
    requestError.value = null
  }

  async function submit(input: BinaryChangeInput): Promise<void> {
    if (submitting.value || pending.value) return
    reset()
    submitting.value = true
    try {
      const started = await createBinaryChangeTask(input)
      if (!signal.aborted) {
        task.value = started
        scheduleRefresh()
      }
    } catch (error) {
      if (!signal.aborted) requestError.value = getApiErrorMessage(error, '未能提交二值变化检测任务')
    } finally {
      if (!signal.aborted) submitting.value = false
    }
  }

  onScopeDispose(() => {
    controller.abort()
    clearTimeout(timer)
  })

  return { task, pending, submitting, requestError, submit, refresh, reset }
}
