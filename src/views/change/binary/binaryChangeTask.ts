import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { createBinaryChangeTask, getBinaryChangeTask } from '@/api/change/binary'
import type { BinaryChangeInput, BinaryChangeTask } from '@/types/change/binary'
import { binaryProgress } from '@/utils/change/binaryProgress'
import { getRequestError } from '@/utils/http/apiError'

const POLL_INTERVAL_MS = 2000
const MAX_RETRY_INTERVAL_MS = 30_000

export function useBinaryChangeTask() {
  const task = shallowRef<BinaryChangeTask | null>(null)
  const submitting = shallowRef(false)
  const refreshing = shallowRef(false)
  const requestError = shallowRef<string | null>(null)
  const waitSeconds = shallowRef<number | null>(null)
  const pending = computed(() => {
    const current = task.value
    return current !== null && (current.status === 'QUEUED' || current.status === 'RUNNING' || current.cleanup_pending)
  })
  const progress = computed(() => {
    const current = task.value
    if (current === null) return null
    return binaryProgress(current.status, current.wait_reason, current.started_at !== null)
  })
  watch(() => progress.value?.waiting === true, (waiting, _, onCleanup) => {
    waitSeconds.value = waiting ? 0 : null
    if (!waiting) return
    const startedAt = Date.now()
    const clock = setInterval(() => {
      waitSeconds.value = Math.max(0, Math.floor((Date.now() - startedAt) / 1000))
    }, 1000)
    onCleanup(() => clearInterval(clock))
  }, { flush: 'sync' })
  let controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let delay = POLL_INTERVAL_MS

  function scheduleRefresh(): void {
    if (pending.value) timer = setTimeout(() => { void refresh() }, delay)
  }

  async function refresh(): Promise<void> {
    const current = task.value
    const { signal } = controller
    if (current === null || !pending.value || refreshing.value || signal.aborted) return
    clearTimeout(timer)
    refreshing.value = true
    try {
      const updated = await getBinaryChangeTask(current.task_id, signal)
      if (signal.aborted) return
      task.value = updated
      requestError.value = null
      delay = POLL_INTERVAL_MS
    } catch (error) {
      if (signal.aborted) return
      const failure = getRequestError(error, '暂时无法获取最新进度')
      if (failure.notified || failure.kind === 'cancelled') return
      const reason = failure.kind === 'network' ? '网络中断，暂时查不到进度' : failure.message.replace(/[。！]$/, '')
      const retry = failure.kind !== 'session-expired' && failure.status !== 403 && failure.status !== 404
      requestError.value = `${reason}。当前显示上次查到的进度。${retry ? '页面会自动重新查询。' : ''}`
      if (!retry) return
      delay = Math.min(MAX_RETRY_INTERVAL_MS, delay * 2)
    } finally {
      if (!signal.aborted) refreshing.value = false
    }
    scheduleRefresh()
  }

  function reset(): void {
    controller.abort()
    controller = new AbortController()
    clearTimeout(timer)
    delay = POLL_INTERVAL_MS
    task.value = null
    requestError.value = null
    submitting.value = false
    refreshing.value = false
  }

  async function resume(taskId: string, originalSignal: AbortSignal): Promise<BinaryChangeTask | null> {
    if (task.value?.task_id === taskId) {
      await refresh()
      return task.value
    }
    reset()
    const combined = AbortSignal.any([controller.signal, originalSignal])
    const original = await getBinaryChangeTask(taskId, combined)
    if (combined.aborted) return null
    task.value = original
    scheduleRefresh()
    return original
  }

  async function submit(input: BinaryChangeInput): Promise<BinaryChangeTask | null> {
    if (submitting.value || pending.value) return null
    reset()
    const { signal } = controller
    submitting.value = true
    try {
      const started = await createBinaryChangeTask(input)
      if (signal.aborted) return null
      task.value = started
      scheduleRefresh()
      return started
    } catch (error) {
      if (signal.aborted) return null
      const failure = getRequestError(error, '检测任务未能提交，请稍后再点“开始检测”。')
      if (failure.notified || failure.kind === 'cancelled') return null
      const reason = failure.message.replace(/[。！]$/, '')
      const unknown = ['network', 'timeout', 'gateway', 'server', 'invalid-response'].includes(failure.kind)
      if (failure.kind === 'network') {
        requestError.value = '网络已断开，暂时无法确认检测任务是否已提交。已保留所选影像和模型。网络恢复后请查看“变化历史”，暂时查不到也不要重复提交。'
      } else if (failure.kind === 'server') {
        requestError.value = '系统故障，暂时无法确认检测任务是否已提交。已保留所选影像和模型。请联系开发人员，稍后查看“变化历史”，勿重复提交。'
      } else if (unknown) {
        requestError.value = '暂时无法确认检测任务是否已提交。选好的影像和模型都还在。请稍后查看“变化历史”，暂时查不到也不要重复提交。'
      } else {
        requestError.value = `${reason}。所选影像和模型仍在本页。`
      }
      return null
    } finally {
      if (!signal.aborted) submitting.value = false
    }
  }

  onScopeDispose(() => {
    controller.abort()
    clearTimeout(timer)
  })

  return { task, progress, waitSeconds, pending, submitting, refreshing, requestError, submit, refresh, reset, resume }
}
