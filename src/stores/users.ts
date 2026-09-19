import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { User } from '@/types/user'

export const useUsersStore = defineStore('users', () => {
  const token = ref<string | null>(null)
  const userInfo = ref<User | null>(null)

  return { token, userInfo }
},
{
  persist: true
})
