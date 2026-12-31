import { readChangeModel } from '@/api/change/classificationContract'
import type { ChangeModelSelection, ChangeResultModel } from '@/types/change/classification'
import type { ImageRecord } from '@/types/image/catalog'
import type { ChangePeriodFeedback } from '@/utils/change/classificationProgress'
import { isRecord } from '@/utils/http/apiError'

export type ChangeInputs = {
  modelId: number
  beforeImage: ImageRecord
  afterImage: ImageRecord
  selectedVersion?: ChangeModelSelection
}

export type ChangeProgress = {
  phase: string
  updatedAt?: string
  periods?: ChangePeriodFeedback
  failureReason?: string
}

export type PendingSubmission = { retryOf?: string; resubmitted?: true }

export type StoredJob = ChangeInputs & {
  requestId: string
  taskId?: number
  model?: ChangeResultModel
  readOnly?: boolean
  modelConfirmed?: true
  pauseReason?: string
  matrixSaved?: true
  progress?: ChangeProgress
  submission?: PendingSubmission
  // 旧会话只保留文字，其中的时间是浏览器收到回复的时刻。
  lastKnownProgress?: string
}

export type ChangeSessionStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function isStoredProgress(value: unknown): value is ChangeProgress {
  if (!isRecord(value) || typeof value.phase !== 'string'
    || (value.failureReason !== undefined && typeof value.failureReason !== 'string')
    || (value.updatedAt !== undefined && typeof value.updatedAt !== 'string')) return false
  const { periods } = value
  return periods === undefined || (isRecord(periods) && [periods.before, periods.after].every(period => (
    isRecord(period) && typeof period.status === 'string' && typeof period.failed === 'boolean'
      && (period.source === undefined || typeof period.source === 'string')
      && (period.reason === undefined || typeof period.reason === 'string')
  )))
}

function isStoredJob(value: unknown): value is StoredJob {
  if (!isRecord(value)) return false
  const { selectedVersion, submission, beforeImage, afterImage } = value
  return typeof value.requestId === 'string'
    && (value.taskId === undefined || Number.isSafeInteger(value.taskId))
    && (value.model === undefined || readChangeModel(value.model) != null)
    && (value.readOnly === undefined || typeof value.readOnly === 'boolean')
    && (value.modelConfirmed === undefined || value.modelConfirmed === true)
    && (value.pauseReason === undefined || typeof value.pauseReason === 'string')
    && (value.matrixSaved === undefined || value.matrixSaved === true)
    && (value.lastKnownProgress === undefined || typeof value.lastKnownProgress === 'string')
    && (value.progress === undefined || isStoredProgress(value.progress))
    && (selectedVersion === undefined || (isRecord(selectedVersion)
      && Number.isSafeInteger(selectedVersion.version_id) && typeof selectedVersion.version === 'string'))
    && (submission === undefined || (isRecord(submission)
      && (submission.retryOf === undefined || typeof submission.retryOf === 'string')
      && (submission.resubmitted === undefined || submission.resubmitted === true)))
    && Number.isSafeInteger(value.modelId)
    && [beforeImage, afterImage].every(image => isRecord(image) && Number.isSafeInteger(image.id)
      && (image.content_version == null || typeof image.content_version === 'string'))
}

export function changeSessionStorage(userId?: number, taskId?: number, override?: ChangeSessionStorage) {
  const storage = override ?? (typeof sessionStorage === 'undefined' ? undefined : sessionStorage)
  const key = userId === undefined
    ? undefined
    : `change-analysis:${userId}${taskId === undefined ? '' : `:task:${taskId}`}`

  return {
    remove() {
      if (key !== undefined) storage?.removeItem(key)
    },
    write(job: StoredJob) {
      if (key !== undefined) storage?.setItem(key, JSON.stringify(job))
    },
    read(): StoredJob | null {
      if (key === undefined || storage === undefined) return null
      const raw = storage.getItem(key)
      if (raw === null) return null
      try {
        const job: unknown = JSON.parse(raw)
        if (isStoredJob(job)) return job
      } catch {
        // Recover by dropping a corrupt or obsolete tab snapshot.
      }
      storage.removeItem(key)
      return null
    },
  }
}
