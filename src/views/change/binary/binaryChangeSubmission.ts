import type { BinaryChangePreparation, BinaryChangeRetry } from '@/types/change/binary'
import { isBinaryChangeRequestId, isBinaryChangeTaskId } from '@/utils/change/binaryTaskId'
import { isRecord } from '@/utils/http/apiError'

export interface BinaryChangeSubmission extends BinaryChangePreparation {
  requestId: string
  retry?: BinaryChangeRetry
  accepted?: true
  acceptedPersonalTaskId?: number
  resubmitted?: true
}

export function binarySubmissionKey(userId: number, personalTaskId: number | null): string {
  return `binary-change:${userId}:${personalTaskId ?? 'new'}`
}

function isId(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

function isSubmission(value: unknown): value is BinaryChangeSubmission {
  if (!isRecord(value)) return false
  const { input, retry } = value
  return typeof value.requestId === 'string' && isBinaryChangeRequestId(value.requestId)
    && typeof value.beforeName === 'string' && typeof value.afterName === 'string'
    && isRecord(input) && [input.before_image_id, input.after_image_id, input.model_id, input.selected_version_id].every(isId)
    && [input.before_content_version, input.after_content_version].every(version => version === undefined || typeof version === 'string')
    && typeof input.selected_version === 'string'
    && (retry === undefined || isRecord(retry)
      && typeof retry.task_id === 'string' && isBinaryChangeTaskId(retry.task_id)
      && isId(retry.personal_task_id) && isId(retry.expected_attempt_no))
    && (value.resubmitted === undefined || value.resubmitted === true)
    && (value.accepted === undefined || value.accepted === true)
    && (value.acceptedPersonalTaskId === undefined || isId(value.acceptedPersonalTaskId))
}

export function readBinarySubmission(key: string | null): BinaryChangeSubmission | null {
  if (key === null) return null
  try {
    const saved = sessionStorage.getItem(key)
    if (saved === null) return null
    const value: unknown = JSON.parse(saved)
    return isSubmission(value) ? value : null
  } catch {
    // The tab may block storage or have saved an unreadable snapshot.
    return null
  }
}

export function saveBinarySubmission(key: string | null, submission: BinaryChangeSubmission): boolean {
  if (key === null) return false
  try {
    sessionStorage.setItem(key, JSON.stringify(submission))
    return true
  } catch {
    return false
  }
}

export function forgetBinarySubmission(key: string | null, requestId: string): void {
  if (key === null || readBinarySubmission(key)?.requestId !== requestId) return
  sessionStorage.removeItem(key)
}
