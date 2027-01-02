import { AxiosError, isAxiosError } from 'axios'
import { ElMessage } from 'element-plus'
import request from '@/utils/http/request'
import { parseUser } from '@/utils/auth/sessionResponse'
import { readApiErrorEnvelope } from '@/utils/http/apiError'
import { isAccountClosureConflictReason, readAccountClosurePreview } from '@/utils/user/accountClosure'
import { ACCOUNT_DELETION_TIMEOUT_MS } from './accountDeletionTimeout'
import type {
  AccountClosurePreview,
  AccountClosureResult,
  ChangePhonePayload,
  ManagedUser,
  UpdateUserInfoPayload,
  User,
  UserRoleFilter,
} from '@/types/user/accounts'

const userInfoPath = '/users/info'
const accountClosurePath = '/users/deleteUser'

function parseProfileResponse(value: unknown): User {
  try {
    return parseUser(value)
  } catch (error) {
    if (isAxiosError(error)) ElMessage.error(error.message)
    throw error
  }
}

export function changePhone(data: ChangePhonePayload): Promise<User> {
  return request.put<unknown>('/users/changePhone', data, { silentError: true }).then(parseUser)
}

export function getUserInfo(): Promise<User> {
  return request.get<unknown>(userInfoPath).then(parseProfileResponse)
}

export function verifyCurrentSession(): Promise<User> {
  return request.get<unknown>(userInfoPath, {
    headers: { 'Cache-Control': 'no-cache' },
    silentError: true,
  }).then(parseUser)
}

export function listManagedUsers(role: UserRoleFilter, signal: AbortSignal): Promise<ManagedUser[]> {
  return request.get<ManagedUser[]>('/users/manage', { params: { role }, signal, silentError: true })
}

export function promoteUser(id: number): Promise<null> {
  return request.post<null>(`/users/${id}/promote`, undefined, { silentError: true })
}

export function updateUserInfo({ username }: UpdateUserInfoPayload): Promise<User> {
  return request.put<unknown>('/users/updateInfo', { username }, { silentError: true }).then(parseUser)
}

export async function previewAccountClosure(signal: AbortSignal): Promise<AccountClosurePreview> {
  const result = await request.get<unknown>(accountClosurePath, {
    headers: { 'Cache-Control': 'no-cache' },
    signal,
    silentError: true,
  })
  const preview = readAccountClosurePreview(result)
  if (preview === null) {
    throw new AxiosError('暂时无法核对注销范围和未完成工作，请刷新状态。', AxiosError.ERR_BAD_RESPONSE)
  }
  return preview
}

export async function deleteUser(confirmationToken: string): Promise<AccountClosureResult> {
  let result: unknown
  try {
    result = await request.delete<unknown>(accountClosurePath, {
      data: { confirmation_token: confirmationToken },
      timeout: ACCOUNT_DELETION_TIMEOUT_MS,
      silentError: true,
    })
  } catch (error) {
    if (!isAxiosError(error) || error.response?.status !== 409) throw error
    const data = readApiErrorEnvelope(error.response.data)?.data
    if (data === undefined || !isAccountClosureConflictReason(data.reason_code)) throw error
    const preview = readAccountClosurePreview(data)
    if (preview === null) throw error
    return { kind: 'conflict', reason: data.reason_code, preview }
  }
  if (!result || typeof result !== 'object' ||
      !('id' in result) || typeof result.id !== 'number' ||
      !Number.isSafeInteger(result.id) || result.id <= 0 ||
      !('deleted_images' in result) || typeof result.deleted_images !== 'number' ||
      !Number.isSafeInteger(result.deleted_images) || result.deleted_images < 0) {
    throw new AxiosError('暂时无法确认账号是否已注销。请勿重复注销，如需核实，请联系开发人员。', AxiosError.ERR_BAD_RESPONSE)
  }
  return { kind: 'deleted', receipt: { id: result.id, deleted_images: result.deleted_images } }
}
