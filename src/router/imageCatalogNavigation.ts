import type { Router } from 'vue-router'
import { queryImages } from '@/api/image/catalog'
import { imageCatalogFirstPage, useImageCatalogStore } from '@/stores/imageCatalog'
import { useUsersStore } from '@/stores/users'
import imageRoute from './modules/image'

export function registerImageCatalogNavigation(router: Router): void {
  router.afterEach((to, from, failure) => {
    if (failure) return
    if (from.name === imageRoute.name && to.name !== imageRoute.name) {
      useImageCatalogStore().discardFirstPage()
    }
    if (from.name !== 'Login' || to.name !== imageRoute.name) return

    const users = useUsersStore()
    if (users.token) {
      useImageCatalogStore().startFirstPage(users.sessionVersion, signal =>
        queryImages(imageCatalogFirstPage, { signal }),
      )
    }
  })
}
