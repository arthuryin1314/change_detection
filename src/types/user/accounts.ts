import type { SmsProof } from '@/types/common'

export interface User {
  id: number
  username: string
  telNum: string
  is_admin: boolean
  phone_verified: boolean
}

export type ManagedUser = Pick<User, 'id' | 'username' | 'is_admin'>
export type UserRoleFilter = 'all' | 'user' | 'admin'

export interface UpdateUserInfoPayload {
  username: string
}

export interface ChangePhonePayload extends SmsProof {
  telNum: string
  oldPassword: string
}

export const accountClosureBlockerKinds = [
  'image_upload', 'binary_change', 'binary_repair', 'identification', 'classification_change', 'classification_mapping',
  'map_publication', 'vector_export', 'pdf_report', 'change_zip', 'download_transfer', 'cleanup',
  'identification_area_scan',
] as const

export const accountClosureCountKinds = [
  'images', 'tasks', 'identifications', 'comparisons', 'binary_results', 'vector_exports', 'pdf_reports', 'change_zips',
] as const

export const accountClosureConflictReasons = [
  'ACCOUNT_CLOSURE_BLOCKED', 'ACCOUNT_CLOSURE_PREVIEW_REQUIRED', 'ACCOUNT_CLOSURE_PREVIEW_CHANGED',
] as const

export type AccountClosureBlockerKind = typeof accountClosureBlockerKinds[number]
export type AccountClosureCountKind = typeof accountClosureCountKinds[number]
export type AccountClosureConflictReason = typeof accountClosureConflictReasons[number]

export interface AccountClosureTarget {
  type: 'task' | 'image' | 'upload'
  id: string
}

export interface AccountClosureBlocker {
  kind: AccountClosureBlockerKind
  count: number
  targets: AccountClosureTarget[]
}

export interface AccountClosurePreview {
  blockers: AccountClosureBlocker[]
  counts: Record<AccountClosureCountKind, number>
  confirmation_token: string | null
}

export type AccountClosureReceipt = { id: number; deleted_images: number }
export type AccountClosureResult =
  | { kind: 'deleted'; receipt: AccountClosureReceipt }
  | { kind: 'conflict'; reason: AccountClosureConflictReason; preview: AccountClosurePreview }
