import { createRouter, createWebHistory } from 'vue-router'
import authRoutes from './modules/auth'
import layoutRoute from './modules/layout'
import { registerNavigationGuards } from './guards'
import { registerImageCatalogNavigation } from './imageCatalogNavigation'

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [...authRoutes, layoutRoute],
})
registerNavigationGuards(router)
registerImageCatalogNavigation(router)

export default router
