import { AxiosError } from 'axios'
import type { AuthResult } from '@/types/auth/authentication'
import type { User } from '@/types/user/accounts'

type UserIdentity = Pick<User, 'id' | 'username' | 'telNum'> & {
  is_admin?: unknown
  phone_verified?: unknown
}

export function isUserIdentity(value: unknown): value is UserIdentity {
  return !!value && typeof value === 'object' &&
    'id' in value && typeof value.id === 'number' && Number.isSafeInteger(value.id) && value.id > 0 &&
    'username' in value && typeof value.username === 'string' &&
    'telNum' in value && typeof value.telNum === 'string'
}

export function parseUser(value: unknown, invalidMessage = '暂时无法读取账号资料，请刷新页面后再试。'): User {
  if (!isUserIdentity(value) || typeof value.is_admin !== 'boolean' || typeof value.phone_verified !== 'boolean') {
    throw new AxiosError(invalidMessage, AxiosError.ERR_BAD_RESPONSE)
  }
  const { id, username, telNum, is_admin, phone_verified } = value
  return { id, username, telNum, is_admin, phone_verified }
}

export const invalidLoginResponseMessage = '未能正常登录，请重新登录。若仍失败，请联系开发人员。'

export function parseAuthResult(value: unknown): AuthResult {
  if (!value || typeof value !== 'object' ||
      !('token' in value) || typeof value.token !== 'string' || !value.token) {
    throw new AxiosError(invalidLoginResponseMessage, AxiosError.ERR_BAD_RESPONSE)
  }
  const userInfo = parseUser('userInfo' in value ? value.userInfo : undefined,
    '未能获取完整的账号信息，请重新登录。如果仍然无法登录，请联系开发人员。')
  return { token: value.token, userInfo }
}
