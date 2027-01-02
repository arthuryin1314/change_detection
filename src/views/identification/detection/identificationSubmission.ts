import type { ImageRecord } from '@/types/image/catalog'
import type { CreateIdentificationResultPayload, IdentificationResultReference } from '@/types/identification/results'
import { getRequestError, isRecord, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'

export interface IdentificationSelection {
  id: number
  name?: string
  versionId?: number
  version?: string
}

export interface IdentificationRetry {
  resultId: string
  taskId: number
  attemptNo: number
}

export interface SavedIdentificationProgress {
  label: string
  updatedAt?: string
  actualModel?: string
  selectedVersion?: string
  failureReason?: string
}

export interface IdentificationSubmission {
  requestId: string
  image: ImageRecord
  model: IdentificationSelection
  resultId?: string
  retryOf?: IdentificationRetry
  resubmitted?: true
  progress?: SavedIdentificationProgress
}

export function identificationPayload(submission: IdentificationSubmission): CreateIdentificationResultPayload {
  const { requestId, image, model } = submission
  return {
    request_id: requestId,
    image_id: image.id,
    model_id: model.id,
    ...(image.content_version == null ? {} : { image_content_version: image.content_version }),
    selected_model_version_id: model.versionId,
    selected_model_version: model.version,
  }
}

type Confirmation = { kind: 'found'; result: IdentificationResultReference }
  | { kind: 'paused'; reason: string }
  | { kind: 'rejected'; reason: string; code?: string }
  | { kind: 'abandoned' }
export type ResubmissionCheck = { kind: 'paused' | 'rejected'; reason: string } | null

const permanentRejectionCodes = new Set([
  'IDENTIFICATION_REQUEST_DELETED', 'IDENTIFICATION_RESUBMISSION_EXHAUSTED',
  'INPUT_CONTENT_CHANGED', 'INPUT_MASK_CHANGED', 'INPUT_VERSION_UNAVAILABLE',
  'MODEL_NO_CURRENT_VERSION', 'MODEL_VERSION_NOT_FOUND', 'MODEL_VERSION_OFFLINE', 'MODEL_VERSION_UNAVAILABLE',
])

interface ConfirmationFlow {
  send(submission: IdentificationSubmission): Promise<IdentificationResultReference>
  lookup(requestId: string): Promise<IdentificationResultReference>
  checkInputs(submission: IdentificationSubmission): Promise<ResubmissionCheck>
  save(submission: IdentificationSubmission): void
  active(): boolean
  reconnect(delay: number): Promise<void>
  waitForReceipt(signal: AbortSignal): Promise<void>
  now(): number
}

export async function confirmIdentificationSubmission(
  initial: IdentificationSubmission,
  sendFirst: boolean,
  flow: ConfirmationFlow,
): Promise<Confirmation> {
  let submission = initial
  let finished = false
  let acceptReceipt: (receipt: Confirmation) => void
  const receipt = new Promise<Confirmation>(resolve => { acceptReceipt = resolve })
  const requestId = initial.requestId
  const fallback = '暂时无法确认识别任务是否已提交。请点“继续查询”核对原提交。'
  const paused = (reason = fallback): Confirmation => ({ kind: 'paused', reason })
  const rejected = (reason: string, code?: string): Confirmation => ({ kind: 'rejected', reason, code })
  async function send(): Promise<Confirmation | null> {
    let result: IdentificationResultReference
    try {
      result = await flow.send(submission)
    } catch (error) {
      const failure = getRequestError(error)
      if (failure.kind === 'session-expired' || failure.kind === 'cancelled') return paused()
      if (isWriteOutcomeUnconfirmed(failure) || failure.data?.error_code === 'IDENTIFICATION_REQUEST_NOT_ACCEPTED') return null
      return rejected(failure.message, failure.data?.error_code)
    }
    return { kind: 'found', result }
  }

  function sendAndConfirm(): Promise<Confirmation | null> {
    const timer = new AbortController()
    const checking = flow.waitForReceipt(timer.signal).then(() => null)
    const sent = send().then(outcome => {
      // Starting the original request lookup does not invalidate its POST receipt.
      if (outcome?.kind === 'found') acceptReceipt(outcome)
      return outcome
    })
    return Promise.race([sent, checking]).finally(() => timer.abort())
  }

  function active(): boolean {
    return !finished && flow.active()
  }

  async function confirmByRequest(): Promise<Confirmation> {
    const deadline = flow.now() + 120_000
    let delay = 0
    while (active()) {
      if (delay > 0) await flow.reconnect(delay)
      if (!active()) break
      delay = Math.min(Math.max(1000, delay * 2), 10_000)
      try {
        return { kind: 'found', result: await flow.lookup(requestId) }
      } catch (error) {
        if (!active()) break
        const failure = getRequestError(error)
        const { data } = failure
        if (data?.request_id === requestId && data.error_code !== undefined && permanentRejectionCodes.has(data.error_code)) {
          return rejected(data.error_code === 'IDENTIFICATION_REQUEST_DELETED' ? '对应识别记录已删除。' : failure.message, data.error_code)
        }
        if (failure.status === 401 || failure.status === 403 || failure.kind === 'cancelled') return paused(failure.message || fallback)
        if (data?.request_id === requestId && data.error_code === 'IDENTIFICATION_REQUEST_NOT_ACCEPTED'
          && data.resubmission_allowed === true) {
          if (submission.resultId !== undefined) return paused('原提交已受理，暂时无法核对最新状态。请稍后继续查询。')
          if (submission.resubmitted) return rejected('原提交仍未受理。已自动补交一次，请核对条件后手动发起。')
          const checked = await flow.checkInputs(submission)
          if (!active()) break
          if (checked !== null) return checked
          submission = { ...submission, resubmitted: true }
          flow.save(submission)
          const outcome = await sendAndConfirm()
          if (outcome !== null) return outcome
          delay = 0
          continue
        }
        if (flow.now() >= deadline) return paused()
      }
    }
    return { kind: 'abandoned' }
  }

  if (sendFirst) {
    flow.save(submission)
    const outcome = await sendAndConfirm()
    if (outcome !== null) return outcome
  }
  try {
    return await Promise.race([receipt, confirmByRequest()])
  } finally {
    finished = true
  }
}

function isSubmission(value: unknown): value is IdentificationSubmission {
  if (!isRecord(value)) return false
  const { image, model, retryOf, progress } = value
  return typeof value.requestId === 'string' && /^[a-f0-9-]{36}$/i.test(value.requestId)
    && isRecord(image) && Number.isSafeInteger(image.id) && typeof image.image_name === 'string'
    && Array.isArray(image.bbox) && image.bbox.length === 4 && image.bbox.every(Number.isFinite)
    && (image.content_version == null || typeof image.content_version === 'string')
    && isRecord(model) && Number.isSafeInteger(model.id)
    && (model.name === undefined || typeof model.name === 'string')
    && (model.versionId === undefined || Number.isSafeInteger(model.versionId))
    && (model.version === undefined || typeof model.version === 'string')
    && (value.resultId === undefined || typeof value.resultId === 'string')
    && (value.resubmitted === undefined || value.resubmitted === true)
    && (retryOf === undefined || (isRecord(retryOf) && typeof retryOf.resultId === 'string'
      && Number.isSafeInteger(retryOf.taskId) && Number.isSafeInteger(retryOf.attemptNo)))
    && (progress === undefined || (isRecord(progress) && typeof progress.label === 'string'
      && [progress.updatedAt, progress.actualModel, progress.selectedVersion, progress.failureReason]
        .every(field => field === undefined || typeof field === 'string')))
}

export function identificationSubmissionStorage(userId?: number, original?: string) {
  const key = userId === undefined ? undefined
    : `identification:${userId}${original === undefined ? '' : `:${original}`}`
  const storage = key === undefined || typeof sessionStorage === 'undefined' ? undefined : sessionStorage
  return {
    read(): IdentificationSubmission | null {
      if (key === undefined || storage === undefined) return null
      const text = storage.getItem(key)
      if (text === null) return null
      try {
        const value: unknown = JSON.parse(text)
        if (isSubmission(value)) return value
      } catch {
        // Ignore an unreadable snapshot from this tab.
      }
      storage.removeItem(key)
      return null
    },
    write(submission: IdentificationSubmission): void {
      if (key !== undefined) storage?.setItem(key, JSON.stringify(submission))
    },
    remove(): void {
      if (key !== undefined) storage?.removeItem(key)
    },
  }
}
