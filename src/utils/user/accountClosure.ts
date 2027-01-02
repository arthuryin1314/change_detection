import {
  accountClosureBlockerKinds, accountClosureConflictReasons, accountClosureCountKinds,
  type AccountClosureBlocker, type AccountClosureConflictReason, type AccountClosurePreview, type AccountClosureTarget,
} from '@/types/user/accounts'
import { isRecord } from '@/utils/http/apiError'
import { isImageUploadId } from '@/utils/image/uploadId'

function includesValue<const Choice extends string>(values: readonly Choice[], value: unknown): value is Choice {
  return typeof value === 'string' && values.some(choice => choice === value)
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isTarget(value: unknown): value is AccountClosureTarget {
  if (!isRecord(value) || typeof value.id !== 'string') return false
  if (value.type === 'upload') return isImageUploadId(value.id)
  const id = Number(value.id)
  return (value.type === 'task' || value.type === 'image') && /^[1-9]\d*$/u.test(value.id)
    && Number.isSafeInteger(id) && (value.type === 'image' || id <= 2_147_483_647)
}

function isBlocker(value: unknown): value is AccountClosureBlocker {
  return isRecord(value) && includesValue(accountClosureBlockerKinds, value.kind)
    && isCount(value.count) && value.count > 0 && Array.isArray(value.targets) && value.targets.every(isTarget)
}

function isCounts(value: unknown): value is AccountClosurePreview['counts'] {
  return isRecord(value) && accountClosureCountKinds.every(kind => isCount(value[kind]))
}

export function readAccountClosurePreview(value: unknown): AccountClosurePreview | null {
  if (!isRecord(value) || !Array.isArray(value.blockers) || !value.blockers.every(isBlocker) || !isCounts(value.counts)) {
    return null
  }
  const { blockers, counts, confirmation_token } = value
  if (confirmation_token !== null && (typeof confirmation_token !== 'string' || confirmation_token.length === 0)) return null
  if ((confirmation_token === null) !== (blockers.length > 0)) return null
  return { blockers, counts, confirmation_token }
}

export function isAccountClosureConflictReason(value: unknown): value is AccountClosureConflictReason {
  return includesValue(accountClosureConflictReasons, value)
}
