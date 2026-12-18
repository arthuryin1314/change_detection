import request from '@/utils/http/request'
import type {
  ChangePhonePayload,
  ManagedUser,
  UpdateUserInfoPayload,
  User,
  UserRoleFilter,
} from '@/types/user/accounts'

export function changePhone(data: ChangePhonePayload): Promise<User> {
  return request.put<User>('/users/changePhone', data, { silentError: true })
}

export function getUserInfo(): Promise<User> {
  return request.get<User>('/users/info')
}

export function listManagedUsers(role: UserRoleFilter, signal: AbortSignal): Promise<ManagedUser[]> {
  return request.get<ManagedUser[]>('/users/manage', { params: { role }, signal, silentError: true })
}

export function promoteUser(id: number): Promise<null> {
  return request.post<null>(`/users/${id}/promote`)
}

export function updateUserInfo({ username }: UpdateUserInfoPayload): Promise<User> {
  return request.put<User>('/users/updateInfo', { username })
}

export function deleteUser(): Promise<{ id: number; deleted_images: number }> {
  return request.delete<{ id: number; deleted_images: number }>('/users/deleteUser')
}
