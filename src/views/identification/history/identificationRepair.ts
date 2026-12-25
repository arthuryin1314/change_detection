import { computed, onBeforeUnmount, shallowRef, watch, type ComputedRef } from 'vue'
import { createIdentificationResult, getIdentificationResult } from '@/api/identification/results'
import type { IdentificationHistoryDetail, IdentificationResultReference } from '@/types/identification/results'
import { getPublicErrorMessage, getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'

type RepairState =
  | { kind: 'idle'; message: string | null }
  | { kind: 'submitting' | 'unconfirmed' | 'succeeded'; message: string }
  | { kind: 'accepted'; resultId: string; message: string }

export interface IdentificationRepairView {
  available: boolean
  busy: boolean
  disabled: boolean
  message: string | null
}

export function useIdentificationRepair(
  selection: ComputedRef<{ id: string | null; sessionVersion: number; detail: IdentificationHistoryDetail | null }>,
) {
  const state = shallowRef<RepairState>({ kind: 'idle', message: null })
  const checking = shallowRef(false)
  let revision = 0

  function clear() {
    revision += 1
    state.value = { kind: 'idle', message: null }
    checking.value = false
  }

  watch([() => selection.value.id, () => selection.value.sessionVersion], clear, { flush: 'sync' })
  onBeforeUnmount(clear)

  const payload = computed(() => {
    const { id, detail } = selection.value
    if (detail === null || detail.result_id !== id || detail.artifact_check?.status !== 'MISSING') return null
    const source = detail.source
    if (source === null || detail.source_image_id !== source.image.id || source.model.version_id === undefined) return null
    return { image_id: source.image.id, model_id: source.model.id, repair_result_id: detail.result_id }
  })

  const view = computed<IdentificationRepairView>(() => ({
    available: payload.value !== null,
    busy: state.value.kind === 'submitting' || checking.value,
    disabled: state.value.kind !== 'idle' || checking.value,
    message: state.value.message,
  }))

  function acceptStatus(result: IdentificationResultReference): void {
    if (result.status === 'FAILED') {
      const message = getPublicErrorMessage(result.failure?.message) ?? '补件失败，请核对源影像和原模型版本。'
      state.value = { kind: 'idle', message }
    } else if (result.status === 'SUCCEEDED') {
      state.value = { kind: 'succeeded', message: '补件已完成，请点“刷新”核对文件。' }
    } else {
      state.value = {
        kind: 'accepted', resultId: result.result_id,
        message: '补件任务已提交，可以离开本页。请稍后返回这条记录核对文件。',
      }
    }
  }

  async function submit(): Promise<void> {
    const input = payload.value
    if (input === null || view.value.disabled) return
    const currentRevision = ++revision
    state.value = { kind: 'submitting', message: '正在提交补件任务，请暂时保留本页。' }
    try {
      const result = await createIdentificationResult(input)
      if (currentRevision === revision) acceptStatus(result)
    } catch (error) {
      if (currentRevision !== revision) return
      const failure = getRequestError(error, '暂时无法提交补件任务，请稍后再试。')
      if (isWriteOutcomeUnconfirmed(failure)) {
        state.value = { kind: 'unconfirmed', message: '暂时无法确认补件任务是否已提交，请稍后刷新核对。' }
      } else {
        state.value = { kind: 'idle', message: failure.notified || failure.kind === 'cancelled' ? null : failure.message }
      }
    }
  }

  async function verify(): Promise<void> {
    const repair = state.value
    if (repair.kind === 'unconfirmed' || repair.kind === 'succeeded') clear()
    if (repair.kind !== 'accepted' || checking.value) return
    const currentRevision = revision
    checking.value = true
    try {
      const result = await getIdentificationResult(repair.resultId)
      if (currentRevision !== revision) return
      if (result.result_id !== repair.resultId) throw new Error('补件任务编号不符')
      acceptStatus(result)
    } catch (error) {
      if (currentRevision !== revision) return
      const failure = getRequestError(error, '暂时无法核对补件状态，请稍后刷新。')
      if (!failure.notified && failure.kind !== 'cancelled') state.value = { ...repair, message: failure.message }
    } finally {
      if (currentRevision === revision) checking.value = false
    }
  }

  return { view, submit, verify }
}
