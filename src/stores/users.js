import { defineStore } from 'pinia'
import { ref } from 'vue'

export const useUsersStore = defineStore('users', () => {
  const token = ref(null)



  return { token }
},
{
  persist:true
})