import type { RouteRecordRaw } from 'vue-router'

export default [
  {
    path: '/login',
    name: 'Login',
    meta: { public: true },
    component: () => import('@/views/auth/login/index.vue'),
  },
  {
    path: '/forgot-password',
    name: 'ForgotPassword',
    meta: { public: true },
    component: () => import('@/views/auth/forgotPassword/index.vue'),
  },
  {
    path: '/signup',
    name: 'SignUp',
    meta: { public: true },
    component: () => import('@/views/auth/signUp/index.vue'),
  },
] satisfies RouteRecordRaw[]
