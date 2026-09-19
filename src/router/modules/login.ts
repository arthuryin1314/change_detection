import type { RouteRecordRaw } from 'vue-router'

const loginRouter = {
  path:'/login',
  component:()=>import('@/views/login/index.vue'),
  name:'Login',
} satisfies RouteRecordRaw

export default loginRouter
