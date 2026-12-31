import { computed, onMounted, onScopeDispose, shallowRef, watch } from 'vue'
import { createBinaryChangeTask, getBinaryChangeRequest, getBinaryChangeTask, retryBinaryChangeTask } from '@/api/change/binary'
import type { BinaryChangePreparation, BinaryChangeRetry, BinaryChangeTask } from '@/types/change/binary'
import { binaryProgress } from '@/utils/change/binaryProgress'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import { createRequestId } from '@/utils/http/requestId'
import {
  forgetBinarySubmission, readBinarySubmission, saveBinarySubmission, type BinaryChangeSubmission,
} from './binaryChangeSubmission'

const POLL_INTERVAL_MS = 2000
const MAX_RETRY_INTERVAL_MS = 30_000

export function useBinaryChangeTask(storageKey: () => string | null) {
  const task = shallowRef<BinaryChangeTask | null>(null)
  const submission = shallowRef<BinaryChangeSubmission | null>(null)
  const awaitingReceipt = shallowRef(false)
  const submitting = shallowRef(false)
  const refreshing = shallowRef(false)
  const requestError = shallowRef<string | null>(null)
  const waitSeconds = shallowRef<number | null>(null)
  const pending = computed(() => {
    const current = task.value
    return current !== null && (current.status === 'QUEUED' || current.status === 'RUNNING'
      || current.status === 'STOPPING' || current.cleanup_pending)
  })
  const progress = computed(() => {
    const current = task.value
    if (current === null) return null
    return binaryProgress(current.status, current.wait_reason, current.started_at !== null, current.stop_preserves_shared_work)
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
    clearTimeout(timer)
    if (pending.value || awaitingReceipt.value) timer = setTimeout(() => { void refresh() }, delay)
  }

  function accepted(updated: BinaryChangeTask): void {
    const current = submission.value
    if (current !== null && current.accepted !== true) {
      submission.value = { ...current, accepted: true, acceptedPersonalTaskId: updated.personal_task_id ?? undefined }
      saveBinarySubmission(storageKey(), submission.value)
    }
    task.value = updated
    awaitingReceipt.value = false
    requestError.value = null
    delay = POLL_INTERVAL_MS
  }

  function rejected(current: BinaryChangeSubmission, reason: string): void {
    forgetBinarySubmission(storageKey(), current.requestId)
    awaitingReceipt.value = false
    requestError.value = reason
  }

  async function send(current: BinaryChangeSubmission, signal: AbortSignal): Promise<BinaryChangeTask | null> {
    submitting.value = true
    try {
      const updated = current.retry === undefined
        ? await createBinaryChangeTask(current.input, current.requestId, signal)
        : await retryBinaryChangeTask(current.retry, current.requestId, signal)
      if (signal.aborted) return null
      accepted(updated)
      return updated
    } catch (error) {
      if (signal.aborted) return null
      const failure = getRequestError(error, '检测任务未能提交，请稍后再试')
      if (failure.kind === 'session-expired' || failure.kind === 'cancelled'
        || isWriteOutcomeUnconfirmed(failure) || failure.data?.error_code === 'BINARY_REQUEST_NOT_ACCEPTED') {
        awaitingReceipt.value = true
        requestError.value = '暂时无法确认检测任务是否已提交，已保留原编号和所选内容。请留在本页继续查询。'
      } else {
        rejected(current, failure.message)
      }
      return null
    } finally {
      if (!signal.aborted) submitting.value = false
    }
  }

  async function verifyReceipt(current: BinaryChangeSubmission, signal: AbortSignal): Promise<void> {
    try {
      const updated = await getBinaryChangeRequest(current.requestId, signal)
      if (!signal.aborted) accepted(updated)
    } catch (error) {
      if (signal.aborted) return
      const failure = getRequestError(error, '暂时无法查询原提交')
      const { data } = failure
      if (failure.status === 403 || (failure.status === 410 && data?.request_id === current.requestId)) {
        rejected(current, failure.message)
        submission.value = null
        task.value = null
        return
      }
      if (failure.kind === 'session-expired' || failure.kind === 'cancelled') return
      if (data?.request_id === current.requestId && data.resubmission_allowed === false
        && data.error_code !== 'BINARY_REQUEST_UNKNOWN' && data.error_code !== 'BINARY_REQUEST_NOT_ACCEPTED') {
        rejected(current, failure.message)
        return
      }
      if (current.accepted === true) {
        requestError.value = '原提交已经受理，暂时查不到最新状态。请继续查询。'
      } else if (data?.request_id === current.requestId && data.error_code === 'BINARY_REQUEST_NOT_ACCEPTED'
        && data.resubmission_allowed === true && current.resubmitted !== true) {
        // The receipt check has revalidated the original inputs and model.
        const resubmission: BinaryChangeSubmission = { ...current, resubmitted: true }
        if (!saveBinarySubmission(storageKey(), resubmission)) {
          requestError.value = '浏览器无法保存补交状态，请继续查询原提交。'
          return
        }
        submission.value = resubmission
        await send(resubmission, signal)
      } else if (data?.request_id === current.requestId && data.error_code === 'BINARY_REQUEST_NOT_ACCEPTED'
        && current.resubmitted !== true) {
        requestError.value = '原提交暂未受理，正在等待条件恢复。请继续查询。'
      } else {
        requestError.value = failure.kind === 'network'
          ? '网络已断开，暂时无法确认检测任务是否已提交。请留在本页继续查询。'
          : '暂时无法确认检测任务是否已提交。请留在本页继续查询原编号。'
      }
    }
  }

  async function refresh(): Promise<void> {
    const current = task.value
    const { signal } = controller
    if (refreshing.value || submitting.value || signal.aborted) return
    clearTimeout(timer)
    refreshing.value = true
    try {
      if (awaitingReceipt.value && submission.value !== null) {
        delay = Math.min(MAX_RETRY_INTERVAL_MS, delay * 2)
        await verifyReceipt(submission.value, signal)
        return
      }
      if (current === null) return
      const updated = await getBinaryChangeTask(current.task_id, signal, current.personal_task_id ?? undefined)
      if (signal.aborted) return
      task.value = updated
      requestError.value = null
      delay = POLL_INTERVAL_MS
    } catch (error) {
      if (signal.aborted) return
      const failure = getRequestError(error, '暂时无法获取最新进度')
      if (failure.notified || failure.kind === 'cancelled') return
      const reason = failure.kind === 'network' ? '网络中断，暂时查不到进度' : failure.message.replace(/[。！]$/, '')
      const retry = failure.kind !== 'session-expired' && ![403, 404, 410].includes(failure.status ?? 0)
      requestError.value = `${reason}。当前显示上次查到的进度。${retry ? '页面会自动重新查询。' : ''}`
      if (!retry) {
        task.value = null
        requestError.value = reason
        return
      }
      delay = Math.min(MAX_RETRY_INTERVAL_MS, delay * 2)
    } finally {
      if (!signal.aborted) {
        refreshing.value = false
        scheduleRefresh()
      }
    }
  }

  function reset(): void {
    controller.abort()
    controller = new AbortController()
    clearTimeout(timer)
    delay = POLL_INTERVAL_MS
    submission.value = null
    awaitingReceipt.value = false
    task.value = null
    requestError.value = null
    submitting.value = false
    refreshing.value = false
  }

  function clear(): void {
    if (submission.value !== null) forgetBinarySubmission(storageKey(), submission.value.requestId)
    reset()
  }

  function restore(personalTaskId?: number): boolean {
    const key = storageKey()
    const saved = readBinarySubmission(key)
    if (saved === null) return false
    if (personalTaskId !== undefined && saved.acceptedPersonalTaskId === personalTaskId) {
      forgetBinarySubmission(key, saved.requestId)
      return false
    }
    submission.value = saved
    awaitingReceipt.value = true
    void refresh()
    return true
  }

  async function resume(taskId: string, personalTaskId: number, originalSignal: AbortSignal): Promise<BinaryChangeTask | null> {
    if (task.value?.task_id === taskId && task.value.personal_task_id === personalTaskId) {
      await refresh()
      return task.value
    }
    reset()
    const combined = AbortSignal.any([controller.signal, originalSignal])
    const original = await getBinaryChangeTask(taskId, combined, personalTaskId)
    if (combined.aborted) return null
    task.value = original
    scheduleRefresh()
    return original
  }

  async function submit(preparation: BinaryChangePreparation, retry?: BinaryChangeRetry): Promise<BinaryChangeTask | null> {
    if (submitting.value || pending.value || awaitingReceipt.value) return null
    const current: BinaryChangeSubmission = { ...preparation, requestId: createRequestId(), retry }
    if (!saveBinarySubmission(storageKey(), current)) {
      requestError.value = '浏览器无法保存提交编号，请允许本页使用网页存储后再试。'
      return null
    }
    submission.value = current
    requestError.value = null
    const { signal } = controller
    const started = await send(current, signal)
    if (signal.aborted) return null
    if (awaitingReceipt.value) await refresh()
    else scheduleRefresh()
    return started ?? (submission.value?.requestId === current.requestId && submission.value.accepted === true ? task.value : null)
  }

  function reconnect(): void {
    if (awaitingReceipt.value || pending.value) void refresh()
  }

  onMounted(() => globalThis.window?.addEventListener('online', reconnect))
  onScopeDispose(() => {
    globalThis.window?.removeEventListener('online', reconnect)
    controller.abort()
    clearTimeout(timer)
  })

  return {
    task, submission, awaitingReceipt, progress, waitSeconds, pending, submitting, refreshing,
    requestError, submit, refresh, clear, reset, restore, resume,
  }
}
