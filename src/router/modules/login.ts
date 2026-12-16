import type { RouteRecordRaw } from 'vue-router'

const loginRouter = {
  path:'/login',
  component:()=>import('@/views/login/index.vue'),
  name:'Login',
} satisfies RouteRecordRaw

export const forgotPasswordRouter = {
  path: '/forgot-password',
  component: () => import('@/views/forgotPassword/index.vue'),
  name: 'ForgotPassword',
} satisfies RouteRecordRaw

export default loginRouter
