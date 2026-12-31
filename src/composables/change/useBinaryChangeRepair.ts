import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { createBinaryChangeRepair, getBinaryChangeRepair } from '@/api/change/binary'
import { useTaskPolling } from '@/composables/task/useTaskPolling'
import { useUsersStore } from '@/stores/users'
import type { BinaryChangeRepair, BinaryChangeResult } from '@/types/change/binary'
import { isBinaryChangeRequestId } from '@/utils/change/binaryTaskId'
import { getRequestError } from '@/utils/http/apiError'
import { createRequestId } from '@/utils/http/requestId'

function repairInProgress(repair: BinaryChangeRepair | null): boolean {
  return repair !== null && ['QUEUED', 'RUNNING', 'STOPPING'].includes(repair.status)
}

export function useBinaryChangeRepair(
  taskId: string,
  currentResult: () => BinaryChangeResult,
  refreshResult: (historyUnavailable?: true) => void,
) {
  const users = useUsersStore()
  const session = users.sessionVersion
  const storageKey = `binary-repair:${users.userInfo?.id}:${taskId}`
  const lifetime = new AbortController()
  const receipt = shallowRef<BinaryChangeRepair | null>(null)
  const requestId = shallowRef<string | null>(readPendingRequest())
  const submitting = shallowRef(false)
  const canResubmit = shallowRef(false)
  const unavailable = shallowRef(false)
  const error = shallowRef<string | null>(null)
  const repair = computed(() => {
    const server = currentResult().repair ?? null
    const local = receipt.value
    if (local === null || (server !== null && (server.personal_task_id > local.personal_task_id
      || (server.id === local.id && !repairInProgress(server))))) return server
    return local
  })
  const active = computed(() => repairInProgress(repair.value))
  const pending = computed(() => requestId.value !== null)
  const queryId = computed(() => {
    if (submitting.value || unavailable.value) return null
    const trackedId = active.value ? repair.value?.request_id ?? null : null
    return canResubmit.value ? trackedId ?? requestId.value : requestId.value ?? trackedId
  })

  function readPendingRequest(): string | null {
    try {
      const saved = sessionStorage.getItem(storageKey)
      return saved !== null && isBinaryChangeRequestId(saved) ? saved : null
    } catch {
      return null
    }
  }

  function savePendingRequest(id: string | null): void {
    const previous = requestId.value
    requestId.value = id
    try {
      if (id !== null) sessionStorage.setItem(storageKey, id)
      else if (readPendingRequest() === previous) sessionStorage.removeItem(storageKey)
    } catch {
      // Keep the receipt number in memory when the browser blocks storage.
    }
  }

  watch([canResubmit, () => currentResult().raster_status], ([receiptUnknown, rasterStatus]) => {
    if (!receiptUnknown || rasterStatus !== 'available') return
    savePendingRequest(null)
    canResubmit.value = false
    error.value = null
  })

  function current(signal = lifetime.signal): boolean {
    return !signal.aborted && !lifetime.signal.aborted && users.sessionVersion === session
  }

  function accept(accepted: BinaryChangeRepair): void {
    const previous = repair.value
    receipt.value = accepted
    if (requestId.value === accepted.request_id) savePendingRequest(null)
    if (!pending.value) {
      canResubmit.value = false
      error.value = null
    }
    if (!repairInProgress(accepted) && (previous?.id !== accepted.id || repairInProgress(previous))) refreshResult()
  }

  const { refresh, manualQuerying } = useTaskPolling(queryId, async (id, signal) => {
    if (id === null || !current(signal)) return true
    try {
      const status = await getBinaryChangeRepair(taskId, id, signal)
      if (current(signal) && queryId.value === id) accept(status)
      return true
    } catch (cause) {
      if (!current(signal) || queryId.value !== id) return true
      const failure = getRequestError(cause, '暂时无法查询修复进度，请稍后重新查询。')
      if (failure.kind === 'cancelled' || failure.notified) return true
      const awaitingThisReceipt = requestId.value === id
      const unknownReceipt = awaitingThisReceipt && failure.data?.error_code === 'BINARY_REPAIR_REQUEST_UNKNOWN'
      if (failure.status === 403 || failure.status === 410 || (failure.status === 404 && !unknownReceipt)) {
        if (requestId.value === id) savePendingRequest(null)
        unavailable.value = true
        error.value = failure.message
        refreshResult(true)
        return true
      }
      if (awaitingThisReceipt) canResubmit.value = unknownReceipt && failure.data?.resubmission_allowed === true
      error.value = awaitingThisReceipt
        ? '暂未确认这次修复是否已受理。请继续查询受理情况。'
        : failure.message
      return false
    }
  }, () => queryId.value !== null)

  async function submit(): Promise<void> {
    if (!current() || unavailable.value || submitting.value || active.value || (pending.value && !canResubmit.value)) return
    const id = requestId.value ?? createRequestId()
    savePendingRequest(id)
    submitting.value = true
    canResubmit.value = false
    error.value = null
    try {
      const accepted = await createBinaryChangeRepair(taskId, id, lifetime.signal)
      if (current()) accept(accepted)
    } catch (cause) {
      if (!current()) return
      const failure = getRequestError(cause, '暂时无法确认是否受理修复。')
      const { status } = failure
      if (status !== undefined && status >= 400 && status < 500 && status !== 408 && status !== 429) {
        savePendingRequest(null)
        error.value = failure.message
        refreshResult()
      }
    } finally {
      if (current()) submitting.value = false
    }
  }

  onScopeDispose(() => lifetime.abort())
  return { repair, active, pending, canResubmit, unavailable, submitting, error, submit, refresh, manualQuerying }
}
