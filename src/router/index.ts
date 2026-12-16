import { createRouter, createWebHistory } from 'vue-router'
import loginRouter, { forgotPasswordRouter } from './modules/login'
import layoutRouter from './modules/layout'
import signUpRouter from './modules/signUp'
import { useUsersStore } from '@/stores/users'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    loginRouter,
    forgotPasswordRouter,
    layoutRouter,
    signUpRouter
  ],
})
router.beforeEach((to) => {
  const token = useUsersStore().token
  const publicPaths = ['/login', '/signup', forgotPasswordRouter.path]
  if (!token && !publicPaths.includes(to.path)) {
    return '/login'
  }
  return true
})
export default router
