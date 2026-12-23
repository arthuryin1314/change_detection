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
      const reason = failure.kind === 'network' ? '请先检查网络，再' : ''
      const server = failure.kind === 'server' ? `${failure.message}。` : ''
      requestError.value = `${server}暂时无法获取最新进度，任务已提交。${reason}点“刷新任务状态”继续查看。`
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
      const failure = getRequestError(error, '暂时无法提交检测，请稍后再试。')
      if (failure.notified || failure.kind === 'cancelled') return
      const reason = failure.message.replace(/[。！]$/, '')
      const unknown = ['network', 'timeout', 'gateway', 'server', 'invalid-response'].includes(failure.kind)
      if (unknown) {
        const cause = failure.kind === 'network' ? '网络连接中断。' : failure.kind === 'server' ? `${reason}。` : ''
        const next = failure.kind === 'network' ? '请恢复网络后查看' : '请稍后查看'
        requestError.value = `${cause}暂时无法确认是否提交成功。已保留所选影像和模型，${next}“变化历史”。暂时查不到也请勿连续提交。`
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
