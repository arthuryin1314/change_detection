import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { User } from '@/types/user/accounts'

// 旧版持久化会话由用户资料接口补齐身份和手机号验证状态。
type StoredUser = Pick<User, 'id' | 'username' | 'telNum'> & Partial<Pick<User, 'is_admin' | 'phone_verified'>>

export const useUsersStore = defineStore('users', () => {
  const token = ref<string | null>(null)
  const userInfo = ref<StoredUser | null>(null)

  return { token, userInfo }
},
{
  persist: true
})
