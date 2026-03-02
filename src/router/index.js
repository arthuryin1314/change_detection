import { createRouter, createWebHistory } from 'vue-router'
import loginRouter from './modules/login'
import layoutRouter from './modules/layout'
import signUpRouter from './modules/signUp'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    loginRouter,
    layoutRouter,
    signUpRouter
  ],
})

export default router
