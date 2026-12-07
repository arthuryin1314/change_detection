export interface User {
  id: number
  username: string
  telNum: string
  is_admin: boolean
}

export interface RegisterPayload {
  name: string
  telNum: string
  password: string
  is_admin: boolean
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
  telNum: string
}

export interface UpdatePasswordPayload {
  oldPassword: string
  password: string
}
