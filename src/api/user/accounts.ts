import { isAxiosError } from 'axios'
import { ElMessage } from 'element-plus'
import request from '@/utils/http/request'
import { parseUser } from '@/utils/auth/sessionResponse'
import type {
  ChangePhonePayload,
  ManagedUser,
  UpdateUserInfoPayload,
  User,
  UserRoleFilter,
} from '@/types/user/accounts'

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
  return request.get<unknown>('/users/info').then(parseProfileResponse)
}

export function listManagedUsers(role: UserRoleFilter, signal: AbortSignal): Promise<ManagedUser[]> {
  return request.get<ManagedUser[]>('/users/manage', { params: { role }, signal, silentError: true })
}

export function promoteUser(id: number): Promise<null> {
  return request.post<null>(`/users/${id}/promote`)
}

export function updateUserInfo({ username }: UpdateUserInfoPayload): Promise<User> {
  return request.put<unknown>('/users/updateInfo', { username }).then(parseProfileResponse)
}

export function deleteUser(): Promise<{ id: number; deleted_images: number }> {
  return request.delete<{ id: number; deleted_images: number }>('/users/deleteUser')
}
