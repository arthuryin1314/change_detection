import request from '@/utils/request'
import type { ApiResponse } from '@/types/common'
import type {
  AuthResult,
  LoginPayload,
  RegisterPayload,
  UpdatePasswordPayload,
  UpdateUserInfoPayload,
  User,
} from '@/types/user'

export function register(user: RegisterPayload) {
  return request<ApiResponse<AuthResult>>({
    url: '/users/register',
    method: 'post',
    data: user
  })
}

export function login(user: LoginPayload) {
  return request<ApiResponse<AuthResult>>({
    url: '/users/login',
    method: 'post',
    data: user
  })
}

export function getUserInfo() {
  return request<ApiResponse<User>>({
    url: '/users/info',
    method: 'get'
  })
}

export function updateUserInfo(data: UpdateUserInfoPayload) {
  return request<ApiResponse<User>>({
    url: '/users/updateInfo',
    method: 'put',
    data
  })
}

export function updatePassword(data: UpdatePasswordPayload) {
  return request<ApiResponse>({
    url: '/users/updatePassword',
    method: 'put',
    data
  })
}

export function logout() {
  return request<ApiResponse>({
    url: '/users/logout',
    method: 'post'
  })
}

export function deleteUser() {
  return request<ApiResponse<{ id: number; deleted_images: number }>>({
    url: '/users/deleteUser',
    method: 'delete'
  })
}
