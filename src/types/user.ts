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
