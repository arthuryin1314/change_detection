import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { User } from '@/types/user'

// 旧版持久化会话由用户资料接口补齐身份。
type StoredUser = Omit<User, 'is_admin'> & { is_admin?: boolean }

export const useUsersStore = defineStore('users', () => {
  const token = ref<string | null>(null)
  const userInfo = ref<StoredUser | null>(null)

  return { token, userInfo }
},
{
  persist: true
})
