import { computed, onScopeDispose, shallowRef } from 'vue'
import type { HistoryDeletionConfirmation, HistoryDeletionPreview, HistoryDeletionResult } from '@/types/result/historyDeletion'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'

interface DeletionReview<Id> {
  data: HistoryDeletionPreview<Id>
  labels: Map<Id, string>
  notice?: string
}

type DeletionDialog<Id> =
  | { status: 'closed' | 'loading' | 'stale' }
  | { status: 'error'; message: string }
  | ({ status: 'preview' | 'confirming' | 'checking' | 'unconfirmed' } & DeletionReview<Id>)

interface HistoryDeletionOptions<Id> {
  preview(ids: Id[]): Promise<HistoryDeletionPreview<Id>>
  confirm(token: string, ids: Id[]): Promise<HistoryDeletionConfirmation<Id>>
  onUnavailable(ids: Id[]): void
  onCompleted(result: HistoryDeletionResult<Id>, labels: Map<Id, string>, unavailableIds: Id[]): void
  notifyUnavailable(count: number): void
}

export const previewChangedMessage = '删除影响范围已变化。尚未删除任何记录，请重新核对后再确认。'

export function useHistoryDeletion<Id extends string | number>(options: HistoryDeletionOptions<Id>) {
  const dialog = shallowRef<DeletionDialog<Id>>({ status: 'closed' })
  const busy = computed(() => dialog.value.status === 'confirming' || dialog.value.status === 'checking')
  const review = computed(() => {
    const current = dialog.value
    return current.status === 'preview' || current.status === 'confirming' ? current : null
  })
  const unavailableIds = new Set<Id>()
  let revision = 0

  function reset(): void {
    revision += 1
    unavailableIds.clear()
    dialog.value = { status: 'closed' }
  }
  onScopeDispose(reset)

  function close(): void {
    if (busy.value) return
    const unavailable = [...unavailableIds]
    reset()
    if (unavailable.length > 0) options.onUnavailable(unavailable)
  }

  function collectUnavailable(preview: HistoryDeletionPreview<Id>): number {
    for (const id of preview.deletable_ids) unavailableIds.delete(id)
    let unavailableCount = 0
    for (const item of preview.excluded) {
      if (item.reason === 'NOT_AVAILABLE') {
        unavailableIds.add(item.result_id)
        unavailableCount += 1
      } else {
        unavailableIds.delete(item.result_id)
      }
    }
    return unavailableCount
  }

  async function load(labels: Map<Id, string>): Promise<void> {
    const { status } = dialog.value
    if (status !== 'closed' && status !== 'stale') return
    const requested = ++revision
    dialog.value = { status: 'loading' }
    try {
      const data = await options.preview([...labels.keys()])
      if (requested !== revision) return
      collectUnavailable(data)
      dialog.value = { status: 'preview', data, labels }
    } catch (error) {
      if (requested !== revision) return
      const failure = getRequestError(error, '暂时无法检查所选记录')
      if (failure.notified || failure.kind === 'cancelled') {
        reset()
        return
      }
      const message = failure.kind === 'session-expired' || failure.kind === 'business' || failure.kind === 'server'
        ? `${failure.message.replace(/[。！]$/, '')}。尚未删除任何记录。`
        : failure.kind === 'network'
          ? '网络连接中断，尚未删除任何记录。请恢复网络，关闭窗口后再点“查看可删除的记录”。'
          : '暂时无法检查所选记录，尚未删除任何记录。请关闭窗口后再点“查看可删除的记录”。'
      dialog.value = { status: 'error', message }
    }
  }

  async function submit(): Promise<void> {
    const preview = dialog.value
    if (preview.status !== 'preview' || preview.data.confirmation_token === null) return
    const requested = ++revision
    dialog.value = { ...preview, status: 'confirming' }
    try {
      const data = await options.confirm(preview.data.confirmation_token, [...preview.labels.keys()])
      if (requested !== revision) return
      if ('previewChanged' in data) {
        if (data.preview === undefined) {
          dialog.value = { status: 'stale' }
        } else {
          collectUnavailable(data.preview)
          dialog.value = { ...preview, data: data.preview, notice: previewChangedMessage }
        }
        return
      }
      const unavailable = [...unavailableIds]
      reset()
      options.onCompleted(data, preview.labels, unavailable)
    } catch (error) {
      if (requested !== revision) return
      const failure = getRequestError(error, '暂时无法确认删除结果')
      if (failure.notified || failure.kind === 'cancelled') {
        reset()
        return
      }
      if (isWriteOutcomeUnconfirmed(failure) || failure.kind === 'unknown') {
        await checkResult(preview)
        return
      }
      dialog.value = { status: 'error', message: failure.message }
    }
  }

  async function checkResult(previous: DeletionReview<Id>): Promise<void> {
    const requested = ++revision
    dialog.value = { ...previous, status: 'checking' }
    // Query the reviewed candidates without repeating the write.
    const ids = previous.data.deletable_ids
    try {
      const data = await options.preview(ids)
      if (requested !== revision) return
      const nowUnavailable = collectUnavailable(data)
      const unavailable = [...unavailableIds]
      if (nowUnavailable === ids.length) {
        reset()
        options.onUnavailable(unavailable)
        options.notifyUnavailable(unavailable.length)
        return
      }
      const labels = new Map([...previous.labels].filter(([id]) => ids.includes(id)))
      const unavailableNotice = unavailable.length > 0
        ? `已核对，${unavailable.length} 条记录已不可用。` : '已重新核对。'
      const nextStep = data.deletable_ids.length === 0 ? '请查看仍保留的记录。'
        : `${data.deletable_ids.length} 条记录目前仍可删除，请核对后再确认。`
      dialog.value = { status: 'preview', data, labels, notice: unavailableNotice + nextStep }
    } catch {
      if (requested === revision) dialog.value = { ...previous, status: 'unconfirmed' }
    }
  }

  function recheck(): void {
    const current = dialog.value
    if (current.status === 'unconfirmed') void checkResult(current)
  }

  return { dialog, review, busy, reset, close, load, submit, recheck }
}
