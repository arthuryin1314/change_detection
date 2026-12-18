import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, watch } from 'vue'
import { getImageDetails } from '@/api/image/catalog'
import { useImageCatalogStore, type ImageCatalogNotice } from '@/stores/imageCatalog'
import { useUsersStore } from '@/stores/users'
import type { ImageRecord } from '@/types/image/catalog'

export function useImageCatalogSelection(
  selectedId: () => number | null,
  replace: (image: ImageRecord | null) => void,
): () => void {
  const catalog = useImageCatalogStore()
  const users = useUsersStore()
  const session = users.sessionVersion
  const selection = computed(() => {
    const id = selectedId()
    return id === null ? undefined : catalog.changes.get(id)
  })
  let active = false
  let handled: ImageCatalogNotice | undefined
  let pending: ImageCatalogNotice | undefined

  async function synchronize(): Promise<void> {
    const id = selectedId()
    const notice = selection.value
    const isCurrent = () => active && session === users.sessionVersion && selectedId() === id && selection.value === notice
    if (id === null || notice === undefined || !isCurrent()) return

    if (notice.kind === 'deleted') {
      replace(null)
    } else if (notice.kind === 'updated' && notice !== handled && notice !== pending) {
      pending = notice
      const image = await getImageDetails(id).catch(() => null).finally(() => {
        if (pending === notice) pending = undefined
      })
      if (image === null || !isCurrent()) return
      handled = notice
      replace(image)
    }
  }

  function activate(): void {
    active = true
    void synchronize()
  }

  function deactivate(): void {
    active = false
  }

  onMounted(activate)
  onActivated(activate)
  onDeactivated(deactivate)
  onBeforeUnmount(deactivate)
  watch(selection, synchronize)

  return function acceptCurrentSelection(): void {
    const notice = selection.value
    if (notice?.kind === 'updated') handled = notice
  }
}
