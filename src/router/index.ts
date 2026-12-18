import { createRouter, createWebHistory } from 'vue-router'
import authRoutes from './modules/auth'
import layoutRoute from './modules/layout'
import { registerNavigationGuards } from './guards'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [...authRoutes, layoutRoute],
})
registerNavigationGuards(router)

export default router
