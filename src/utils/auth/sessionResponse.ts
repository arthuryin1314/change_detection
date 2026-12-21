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

export function parseUser(value: unknown): User {
  if (!isUserIdentity(value) || typeof value.is_admin !== 'boolean' || typeof value.phone_verified !== 'boolean') {
    throw new AxiosError('用户资料响应无效', AxiosError.ERR_BAD_RESPONSE)
  }
  const { id, username, telNum, is_admin, phone_verified } = value
  return { id, username, telNum, is_admin, phone_verified }
}

export function parseAuthResult(value: unknown): AuthResult {
  if (!value || typeof value !== 'object' ||
      !('token' in value) || typeof value.token !== 'string' || !value.token ||
      !('userInfo' in value)) {
    throw new AxiosError('登录会话响应无效', AxiosError.ERR_BAD_RESPONSE)
  }
  return { token: value.token, userInfo: parseUser(value.userInfo) }
}
