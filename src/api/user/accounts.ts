import { AxiosError, isAxiosError } from 'axios'
import { ElMessage } from 'element-plus'
import request from '@/utils/http/request'
import { parseUser } from '@/utils/auth/sessionResponse'
import { ACCOUNT_DELETION_TIMEOUT_MS } from './accountDeletionTimeout'
import type {
  ChangePhonePayload,
  ManagedUser,
  UpdateUserInfoPayload,
  User,
  UserRoleFilter,
} from '@/types/user/accounts'

const userInfoPath = '/users/info'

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

export async function deleteUser(): Promise<{ id: number; deleted_images: number }> {
  const result = await request.delete<unknown>('/users/deleteUser', {
    timeout: ACCOUNT_DELETION_TIMEOUT_MS,
    silentError: true,
  })
  if (!result || typeof result !== 'object' ||
      !('id' in result) || typeof result.id !== 'number' ||
      !Number.isSafeInteger(result.id) || result.id <= 0 ||
      !('deleted_images' in result) || typeof result.deleted_images !== 'number' ||
      !Number.isSafeInteger(result.deleted_images) || result.deleted_images < 0) {
    throw new AxiosError('暂时无法确认账号是否已注销。请先不要重复注销，如需核实请联系管理员。', AxiosError.ERR_BAD_RESPONSE)
  }
  return { id: result.id, deleted_images: result.deleted_images }
}
