import type { SmsProof } from '@/types/common'

export interface User {
  id: number
  username: string
  telNum: string
  is_admin: boolean
  phone_verified: boolean
}

export type ManagedUser = Pick<User, 'id' | 'username' | 'is_admin'>
export type UserRoleFilter = 'all' | 'user' | 'admin'

export interface UpdateUserInfoPayload {
  username: string
}

export interface ChangePhonePayload extends SmsProof {
  telNum: string
  oldPassword: string
}
