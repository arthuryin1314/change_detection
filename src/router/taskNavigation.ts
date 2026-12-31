import type { RouteLocationRaw } from 'vue-router'
import type { InferenceTaskKind, TaskStatus, TaskTarget } from '@/types/task/center'
import type { VectorExportItem } from '@/types/result/vectorExport'
import { isBinaryChangeTaskId } from '@/utils/change/binaryTaskId'

export const taskRoutes: Record<InferenceTaskKind, string> = {
  identification: 'Identification',
  binary_change: 'BinaryChange',
  classification_change: 'Change',
}

export const taskActionPrefixes: Record<InferenceTaskKind, string> = {
  identification: 'identification',
  binary_change: 'binary',
  classification_change: 'classification',
}

export function vectorExportResultRoute({ source, result_id }: VectorExportItem): RouteLocationRaw {
  if (source === 'identification') return { name: 'IdentificationHistory', query: { resultId: result_id } }
  return source === 'binary_change'
    ? { name: 'ChangeHistory', query: { mode: 'binary', resultId: `binary:${result_id}` } }
    : { name: 'ChangeHistory', query: { mode: 'classification', resultId: result_id } }
}

export function classificationChangeHistoryRoute(target: TaskTarget, status: TaskStatus): RouteLocationRaw | null {
  if (target.kind !== 'classification_change' || target.result_id == null
    || !(target.history_available ?? (status === 'SUCCEEDED' || status === 'PARTIAL'))) return null
  return { name: 'ChangeHistory', query: { mode: 'classification', resultId: target.result_id } }
}

export function binaryRepairHistoryRoute(target: TaskTarget): RouteLocationRaw | null {
  if (target.kind !== 'binary_repair' || !target.history_available
    || target.result_id == null || !isBinaryChangeTaskId(target.result_id)) return null
  return { name: 'ChangeHistory', query: { mode: 'binary', resultId: `binary:${target.result_id}` } }
}

export function taskIdFromQuery(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null
  const id = Number(value)
  return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null
}
