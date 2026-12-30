import type { TaskKind } from '@/types/task/center'

export const taskRoutes: Record<TaskKind, string> = {
  identification: 'Identification',
  binary_change: 'BinaryChange',
  classification_change: 'Change',
}

export const taskActionPrefixes: Record<TaskKind, string> = {
  identification: 'identification',
  binary_change: 'binary',
  classification_change: 'classification',
}

export function taskIdFromQuery(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null
  const id = Number(value)
  return Number.isSafeInteger(id) && id <= 2_147_483_647 ? id : null
}
