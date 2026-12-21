import { defineStore } from 'pinia'
import { shallowReactive, shallowRef } from 'vue'

export type ImageCatalogChange = 'created' | 'updated' | 'deleted'

export interface ImageCatalogNotice {
  kind: ImageCatalogChange
}

export const useImageCatalogStore = defineStore('imageCatalog', () => {
  const revision = shallowRef(0)
  const changes = shallowReactive(new Map<number, ImageCatalogNotice>())

  function notify(imageId: number, change: ImageCatalogChange): void {
    changes.set(imageId, { kind: change })
    revision.value++
  }

  function reset(): void {
    changes.clear()
    revision.value = 0
  }

  return { revision, changes, notify, reset }
})
