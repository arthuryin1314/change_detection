import { createRouter, createWebHistory } from 'vue-router'
import loginRouter from './modules/login'
import layoutRouter from './modules/layout'
import signUpRouter from './modules/signUp'
import { useUsersStore } from '@/stores/users'
const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    loginRouter,
    layoutRouter,
    signUpRouter
  ],
})
router.beforeEach((to, from, next) => {
  const token = useUsersStore().token
  if (to.path !== '/login' && !token) {
    next('/login')
  } else {
    next()
  }
})
export default router
