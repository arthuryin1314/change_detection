import { AxiosError } from 'axios'
import request from '@/utils/request'
import type {
  AuthResult,
  ChangePhonePayload,
  LoginPayload,
  ManagedUser,
  PasswordResetAuthorization,
  RegisterPayload,
  ResetPasswordPayload,
  SmsProof,
  SmsRequestResult,
  UpdatePasswordPayload,
  UpdateUserInfoPayload,
  User,
  UserRoleFilter,
} from '@/types/user'

const passwordRecoveryRequest = { anonymous: true, silentError: true }

export function register(user: RegisterPayload): Promise<AuthResult> {
  return request.post<AuthResult>('/users/register', user, { silentError: true })
}

export function sendRegistrationSms(telNum: string): Promise<SmsRequestResult> {
  return request.post<SmsRequestResult>('/users/register/sms', { telNum }, { silentError: true })
}

export async function sendPasswordResetSms(telNum: string): Promise<SmsRequestResult> {
  const result = await request.post<unknown>('/users/resetPassword/sms', { telNum }, passwordRecoveryRequest)
  if (!result || typeof result !== 'object' ||
      !('request_id' in result) || typeof result.request_id !== 'string' || !result.request_id ||
      !('masked_phone' in result) || typeof result.masked_phone !== 'string' ||
      !('sign' in result) || typeof result.sign !== 'string' ||
      !('retry_after' in result) || typeof result.retry_after !== 'number' ||
      !Number.isSafeInteger(result.retry_after) || result.retry_after < 0) {
    throw new AxiosError('短信回执无效', AxiosError.ERR_BAD_RESPONSE)
  }
  const { request_id, masked_phone, sign, retry_after } = result
  return { request_id, masked_phone, sign, retry_after }
}

export async function verifyPasswordResetSms(telNum: string, proof: SmsProof): Promise<PasswordResetAuthorization> {
  const result = await request.post<unknown>('/users/resetPassword/verify', { telNum, ...proof }, passwordRecoveryRequest)
  if (!result || typeof result !== 'object' ||
      !('reset_token' in result) || typeof result.reset_token !== 'string' || !result.reset_token ||
      !('expires_in' in result) || typeof result.expires_in !== 'number' ||
      !Number.isSafeInteger(result.expires_in) || result.expires_in <= 0) {
    throw new AxiosError('重置授权无效', AxiosError.ERR_BAD_RESPONSE)
  }
  const { reset_token, expires_in } = result
  return { reset_token, expires_in }
}

export async function resetPassword(data: ResetPasswordPayload): Promise<null> {
  const result = await request.put<unknown>('/users/resetPassword', data, passwordRecoveryRequest)
  if (result !== null) {
    throw new AxiosError('密码重置回执无效', AxiosError.ERR_BAD_RESPONSE)
  }
  return result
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
