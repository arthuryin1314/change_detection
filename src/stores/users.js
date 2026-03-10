import { defineStore } from 'pinia'
import { ref } from 'vue'

export const useUsersStore = defineStore('users', () => {
  const token = ref(null)
  const userInfo = ref(null)


  return { token, userInfo }
},
{
  persist:true
})