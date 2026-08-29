import request from '@/utils/request'
import type {
  AuthResult,
  LoginPayload,
  RegisterPayload,
  UpdatePasswordPayload,
  UpdateUserInfoPayload,
  User,
} from '@/types/user'

export function register(user: RegisterPayload): Promise<AuthResult> {
  return request.post<AuthResult>('/users/register', user)
}

export function login(user: LoginPayload): Promise<AuthResult> {
  return request.post<AuthResult>('/users/login', user)
}

export function getUserInfo(): Promise<User> {
  return request.get<User>('/users/info')
}

export function updateUserInfo(data: UpdateUserInfoPayload): Promise<User> {
  return request.put<User>('/users/updateInfo', data)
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
