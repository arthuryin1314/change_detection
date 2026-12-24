import { computed, onScopeDispose, shallowRef } from 'vue'
import { createBinaryChangeTask, getBinaryChangeTask } from '@/api/change/binary'
import type { BinaryChangeInput, BinaryChangeTask } from '@/types/change/binary'
import { getRequestError } from '@/utils/http/apiError'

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
      if (signal.aborted) return
      const failure = getRequestError(error, '暂时无法获取最新进度')
      if (failure.notified || failure.kind === 'cancelled') return
      if (failure.kind === 'network') {
        requestError.value = '任务已提交，网络中断，暂时查不到进度。网络恢复后，请点“刷新任务状态”。'
      } else if (failure.kind === 'server') {
        requestError.value = '任务已提交，系统暂时无法查询进度。请联系开发人员，恢复后点“刷新任务状态”。'
      } else {
        requestError.value = '任务已提交，暂时查不到进度。请点“刷新任务状态”，无需重新提交。'
      }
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
      if (signal.aborted) return
      const failure = getRequestError(error, '检测任务未能提交，请稍后再点“开始检测”。')
      if (failure.notified || failure.kind === 'cancelled') return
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
