import type { RouteRecordRaw } from 'vue-router'

const signUpRouter = {
  path:'/signup',
  name:'SignUp',
  component:()=>import('@/views/auth/signUp/index.vue')
} satisfies RouteRecordRaw

export default signUpRouter
