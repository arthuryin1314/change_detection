export interface User {
  id: number
  username: string
  telNum: string
}

export interface RegisterPayload {
  name: string
  telNum: string
  password: string
}

export interface LoginPayload {
  telNum: string
  password: string
}

export interface AuthResult {
  token: string
  userInfo?: User
}

export interface UpdateUserInfoPayload {
  username: string
  telNum: string
}

export interface UpdatePasswordPayload {
  oldPassword: string
  password: string
}
