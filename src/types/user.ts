export interface User {
  id: number
  username: string
  telNum: string
  is_admin: boolean
  phone_verified: boolean
}

export type ManagedUser = Pick<User, 'id' | 'username' | 'is_admin'>
export type UserRoleFilter = 'all' | 'user' | 'admin'

export interface SmsProof {
  request_id: string
  code: string
}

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

export interface UpdateUserInfoPayload {
  username: string
}

export interface UpdatePasswordPayload {
  oldPassword: string
  password: string
}

export interface ChangePhonePayload extends SmsProof {
  telNum: string
  oldPassword: string
}
