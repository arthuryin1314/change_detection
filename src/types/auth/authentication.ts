import type { SmsProof } from '@/types/common'
import type { User } from '@/types/user/accounts'

export interface RegisterPayload extends SmsProof {
  name: string
  telNum: string
  password: string
  is_admin: boolean
}

export interface SmsRequestResult {
  request_id: string
  masked_phone: string
  sign: string
  retry_after: number
}

export interface PasswordResetAuthorization {
  reset_token: string
  expires_in: number
}

export interface ResetPasswordPayload {
  telNum: string
  reset_token: string
  password: string
}

export interface LoginPayload {
  telNum: string
  password: string
}

export interface AuthResult {
  token: string
  userInfo: User
}

export interface UpdatePasswordPayload {
  oldPassword: string
  password: string
}
