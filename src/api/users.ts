import request from '@/utils/request'
import type {
  AuthResult,
  ChangePhonePayload,
  LoginPayload,
  ManagedUser,
  RegisterPayload,
  SmsRequestResult,
  UpdatePasswordPayload,
  UpdateUserInfoPayload,
  User,
  UserRoleFilter,
} from '@/types/user'

export function register(user: RegisterPayload): Promise<AuthResult> {
  return request.post<AuthResult>('/users/register', user, { silentError: true })
}

export function sendRegistrationSms(telNum: string): Promise<SmsRequestResult> {
  return request.post<SmsRequestResult>('/users/register/sms', { telNum }, { silentError: true })
}

export function sendChangePhoneSms(telNum: string): Promise<SmsRequestResult> {
  return request.post<SmsRequestResult>('/users/changePhone/sms', { telNum }, { silentError: true })
}

export function changePhone(data: ChangePhonePayload): Promise<User> {
  return request.put<User>('/users/changePhone', data, { silentError: true })
}

export function login(user: LoginPayload): Promise<AuthResult> {
  return request.post<AuthResult>('/users/login', user)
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

export function updatePassword(data: UpdatePasswordPayload): Promise<null> {
  return request.put<null>('/users/updatePassword', data)
}

export function logout(): Promise<null> {
  return request.post<null>('/users/logout')
}

export function deleteUser(): Promise<{ id: number; deleted_images: number }> {
  return request.delete<{ id: number; deleted_images: number }>('/users/deleteUser')
}
