import { defineStore } from 'pinia'
import { shallowReactive, shallowRef } from 'vue'
import type { ImagePage } from '@/types/image/catalog'

export const imageCatalogFirstPage: Readonly<{ page: number, pageSize: number }> = { page: 1, pageSize: 10 }

export type ImageCatalogChange = 'created' | 'updated' | 'deleted'

export interface ImageCatalogNotice {
  kind: ImageCatalogChange
}

export const useImageCatalogStore = defineStore('imageCatalog', () => {
  const revision = shallowRef(0)
  const changes = shallowReactive(new Map<number, ImageCatalogNotice>())
  let firstPage: { sessionVersion: number, request: Promise<ImagePage>, controller: AbortController } | undefined

  function discardFirstPage(): void {
    firstPage?.controller.abort()
    firstPage = undefined
  }

  function startFirstPage(sessionVersion: number, query: (signal: AbortSignal) => Promise<ImagePage>): void {
    const controller = new AbortController()
    const request = query(controller.signal)
    // 目录组件可能尚未挂载，保留原始拒绝交给接手请求的组件处理。
    void request.catch(() => undefined)
    firstPage = { sessionVersion, request, controller }
  }

  function takeFirstPage(sessionVersion: number): Promise<ImagePage> | undefined {
    if (firstPage?.sessionVersion !== sessionVersion) {
      discardFirstPage()
      return
    }
    const { request } = firstPage
    firstPage = undefined
    return request
  }

  function notify(imageId: number, change: ImageCatalogChange): void {
    discardFirstPage()
    changes.set(imageId, { kind: change })
    revision.value++
  }

  function reset(): void {
    discardFirstPage()
    changes.clear()
    revision.value = 0
  }

  return { revision, changes, notify, reset, startFirstPage, takeFirstPage, discardFirstPage }
})
