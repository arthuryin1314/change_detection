export interface User {
  id: number
  username: string
  telNum: string
  is_admin: boolean
  phone_verified: boolean
}

export type ManagedUser = Pick<User, 'id' | 'username' | 'is_admin'>
export type UserRoleFilter = 'all' | 'user' | 'admin'

export interface RegisterPayload {
  name: string
  telNum: string
  password: string
  is_admin: boolean
  request_id: string
  code: string
}

export interface RegistrationSmsResult {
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
