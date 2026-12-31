import type { ImageRecord } from '@/types/image/catalog'
import type { IdentificationResultDetail, IdentificationResultReference } from '@/types/identification/results'
import { getPublicErrorMessage, getRequestError } from '@/utils/http/apiError'
import { INFERENCE_QUEUE_LABEL, inferenceWaitLabel, stoppedInferenceMessage } from '@/utils/result/inferenceProgress'
import { resultModelVersionLabels } from '@/utils/model/resultModel'
import type { SavedIdentificationProgress } from './identificationSubmission'

export const identificationLookupPaused = '识别任务已提交，暂时查不到最新进度。请检查网络后点“继续查询”，无需重新提交。'

export function identificationProgress(result: IdentificationResultReference, failureDetail?: string | null): SavedIdentificationProgress {
  const model = result.model
  const update = {
    updatedAt: result.updated_at ?? undefined,
    actualModel: model == null ? undefined : [model.name, model.version, resultModelVersionLabels[model.status]].filter(Boolean).join(' · '),
    selectedVersion: result.selected_model_version && result.selected_model_version !== model?.version ? result.selected_model_version : undefined,
  }
  if (result.status === 'FAILED') {
    const failureReason = getPublicErrorMessage(failureDetail) ?? getPublicErrorMessage(result.failure?.message)
    return { ...update, label: '识别失败', failureReason }
  }
  if (result.status === 'SUCCEEDED') return { ...update, label: '识别完成' }
  if (result.status === 'CANCELLED') return { ...update, label: '已取消排队' }
  if (result.status === 'STOPPING' || result.status === 'STOPPED') {
    return { ...update, label: stoppedInferenceMessage(result.status, result.stop_preserves_shared_work) }
  }
  const position = result.queue_position
  const waiting = inferenceWaitLabel(result.wait_reason)
  if (result.task_status === 'QUEUED') {
    const label = waiting ?? INFERENCE_QUEUE_LABEL
    return { ...update, label: position == null ? label : `排队第 ${position} 位 · ${label}` }
  }
  const stage = result.execution_stage
  const label = waiting ?? (stage === 'PREPARING' ? '正在准备识别任务'
    : stage === 'RECOVERING' ? '正在核对中断的识别任务' : '正在识别')
  return { ...update, label }
}

export interface IdentificationLookup {
  resultId: string
  requestId?: string
  taskId?: number
}

type ProgressOutcome =
  | { kind: 'succeeded'; resultId: string }
  | { kind: 'abandoned' }
  | { kind: 'ended-by-user' }
  | { kind: 'failed' | 'mismatch' | 'deleted'; reason: string }
  | { kind: 'paused'; lookup: IdentificationLookup; reason: string; cause?: unknown }

interface ProgressFlow {
  getResult(lookup: IdentificationLookup): Promise<IdentificationResultDetail>
  watchResult(result: IdentificationResultDetail): void
  reconnect(reason?: string): void
  active(): boolean
  wait(delay?: number): Promise<void>
  now(): number
}

export async function followIdentificationProgress(
  originalLookup: IdentificationLookup,
  firstResult: IdentificationResultDetail | undefined,
  input: { image: ImageRecord; modelId: number },
  flow: ProgressFlow,
): Promise<ProgressOutcome> {
  const timeout = 120_000
  let reconnectDeadline = flow.now() + timeout
  let reconnectDelay = 1000
  let lookup = originalLookup
  const followed = new Set([lookup.requestId ?? lookup.resultId])
  while (flow.active()) {
    let result: IdentificationResultDetail
    try {
      result = firstResult ?? await flow.getResult(lookup)
      firstResult = undefined
    } catch (cause) {
      if (!flow.active()) break
      const failure = getRequestError(cause)
      if (failure.data?.error_code === 'RESOURCE_BUSY' && failure.data.status === 'SUCCEEDED') {
        return { kind: 'paused', lookup, reason: '识别结果已保存，分类图暂时打不开。请稍后点“继续查询”。' }
      }
      if (failure.data?.error_code === 'IDENTIFICATION_REQUEST_DELETED') {
        return { kind: 'deleted', reason: '对应识别记录已删除或已不可查看。' }
      }
      if (failure.kind === 'cancelled' || failure.notified || failure.status === 403 || failure.status === 404) {
        return { kind: 'paused', lookup, reason: '', cause }
      }
      if (!['network', 'timeout', 'gateway', 'invalid-response', 'server'].includes(failure.kind)) throw cause
      const serverReason = failure.kind === 'server'
        ? `${failure.message.replace(/[。！]$/, '')}。识别任务已提交，暂时查不到最新进度。`
        : undefined
      if (flow.now() >= reconnectDeadline) {
        return { kind: 'paused', lookup, reason: serverReason === undefined
          ? identificationLookupPaused : `${serverReason}请点“继续查询”，无需重新提交。` }
      }
      flow.reconnect(serverReason)
      await flow.wait(reconnectDelay)
      reconnectDelay = Math.min(reconnectDelay * 2, 10_000)
      continue
    }
    if (!flow.active()) break

    const { image, modelId } = input
    if (result.result_id !== lookup.resultId || lookup.requestId !== undefined && result.request_id !== lookup.requestId
      || lookup.taskId !== undefined && result.task_id !== lookup.taskId
      || result.source_image_id != null && result.source_image_id !== image.id
      || result.source_model_id != null && result.source_model_id !== modelId
      || image.content_version != null && result.image_content_version != null && result.image_content_version !== image.content_version) {
      return { kind: 'mismatch', reason: '查到的识别记录与原提交不符，请在任务中心核对。' }
    }
    const nextResult = result.latest_result_id ?? result.result_id
    const nextRequest = result.latest_request_id
    const nextAttempt = result.current_attempt_no != null && result.attempt_no != null
      && result.current_attempt_no > result.attempt_no
    if (nextResult !== lookup.resultId || nextAttempt && nextRequest != null && nextRequest !== lookup.requestId) {
      const key = nextRequest ?? nextResult
      if (followed.has(key) || lookup.requestId !== undefined && nextRequest == null) {
        return { kind: 'paused', lookup, reason: '暂时无法定位最新的识别尝试，请稍后继续查询。' }
      }
      lookup = { resultId: nextResult, requestId: nextRequest ?? undefined, taskId: result.task_id ?? undefined }
      followed.add(key)
      continue
    }
    flow.watchResult(result)
    if (result.status === 'FAILED') {
      const reason = getPublicErrorMessage(result.failure_detail) ?? getPublicErrorMessage(result.failure?.message)
        ?? '地物识别失败，系统未提供具体原因。请联系开发人员。'
      return { kind: 'failed', reason }
    }
    if (result.status === 'SUCCEEDED') return { kind: 'succeeded', resultId: result.result_id }
    if (result.status === 'CANCELLED' || result.status === 'STOPPED') return { kind: 'ended-by-user' }
    reconnectDeadline = flow.now() + timeout
    reconnectDelay = 1000
    await flow.wait()
  }
  return { kind: 'abandoned' }
}
