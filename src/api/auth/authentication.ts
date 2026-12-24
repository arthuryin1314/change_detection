import { AxiosError } from 'axios'
import request from '@/utils/http/request'
import { parseAuthResult } from '@/utils/auth/sessionResponse'
import type {
  AuthResult,
  LoginPayload,
  PasswordResetAuthorization,
  RegisterPayload,
  ResetPasswordPayload,
  SmsRequestResult,
  UpdatePasswordPayload,
} from '@/types/auth/authentication'
import type { SmsProof } from '@/types/common'

const passwordRecoveryRequest = { anonymous: true, silentError: true }

export function register(user: RegisterPayload): Promise<AuthResult> {
  return request.post<unknown>('/users/register', user, { anonymous: true, silentError: true }).then(parseAuthResult)
}

export function sendRegistrationSms(telNum: string): Promise<SmsRequestResult> {
  return request.post<unknown>('/users/register/sms', { telNum }, { anonymous: true, silentError: true }).then(parseSmsReceipt)
}

export function sendPasswordResetSms(telNum: string): Promise<SmsRequestResult> {
  return request.post<unknown>('/users/resetPassword/sms', { telNum }, passwordRecoveryRequest).then(parseSmsReceipt)
}

function parseSmsReceipt(result: unknown): SmsRequestResult {
  if (!result || typeof result !== 'object' ||
      !('request_id' in result) || typeof result.request_id !== 'string' || !result.request_id ||
      !('masked_phone' in result) || typeof result.masked_phone !== 'string' ||
      !('sign' in result) || typeof result.sign !== 'string' ||
      !('retry_after' in result) || typeof result.retry_after !== 'number' ||
      !Number.isSafeInteger(result.retry_after) || result.retry_after < 0) {
    throw new AxiosError('暂时无法确认短信是否已发出。请核对手机号，仍未收到短信时点“重新获取”。', AxiosError.ERR_BAD_RESPONSE)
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
    throw new AxiosError('暂时无法确认手机验证是否通过，请稍后再点“下一步”验证。', AxiosError.ERR_BAD_RESPONSE)
  }
  const { reset_token, expires_in } = result
  return { reset_token, expires_in }
}

export async function resetPassword(data: ResetPasswordPayload): Promise<null> {
  const result = await request.put<unknown>('/users/resetPassword', data, passwordRecoveryRequest)
  if (result !== null) {
    throw new AxiosError('暂时无法确认新密码是否已保存。请先返回登录页，用新密码尝试登录。', AxiosError.ERR_BAD_RESPONSE)
  }
  return result
}

export function sendChangePhoneSms(telNum: string): Promise<SmsRequestResult> {
  return request.post<unknown>('/users/changePhone/sms', { telNum }, { silentError: true }).then(parseSmsReceipt)
}

export function login(user: LoginPayload): Promise<AuthResult> {
  return request.post<unknown>('/users/login', user, { anonymous: true, silentError: true }).then(parseAuthResult)
}

export function updatePassword(data: UpdatePasswordPayload): Promise<null> {
  return request.put<null>('/users/updatePassword', data, { silentError: true })
}

export async function logout(): Promise<null> {
  const result = await request.post<unknown>('/users/logout', undefined, { silentError: true })
  if (result !== null) {
    throw new AxiosError('暂时无法确认是否已退出。请刷新页面检查登录状态。', AxiosError.ERR_BAD_RESPONSE)
  }
  return result
}
