import type { RouteRecordRaw } from 'vue-router'

const loginRouter = {
  path:'/login',
  component:()=>import('@/views/auth/login/index.vue'),
  name:'Login',
} satisfies RouteRecordRaw

export const forgotPasswordRouter = {
  path: '/forgot-password',
  component: () => import('@/views/auth/forgotPassword/index.vue'),
  name: 'ForgotPassword',
} satisfies RouteRecordRaw

export default loginRouter
