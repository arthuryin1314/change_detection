import { onActivated, onBeforeUnmount, onDeactivated, onMounted, watch } from 'vue'
import { useImageCatalogStore } from '@/stores/imageCatalog'
import { useUsersStore } from '@/stores/users'

export function useImageCatalogRefresh(refresh: () => Promise<boolean>): void {
  const catalog = useImageCatalogStore()
  const users = useUsersStore()
  const session = users.sessionVersion
  let active = false
  let loadedRevision: number | undefined
  let pendingRevision: number | undefined

  async function refreshIfStale(): Promise<void> {
    const revision = catalog.revision
    if (!active || session !== users.sessionVersion || revision === loadedRevision || revision === pendingRevision) return
    pendingRevision = revision
    try {
      if (await refresh() && pendingRevision === revision) loadedRevision = revision
    } finally {
      if (pendingRevision === revision) pendingRevision = undefined
    }
  }

  function activate(): void {
    active = true
    void refreshIfStale()
  }

  function deactivate(): void {
    active = false
  }

  onMounted(activate)
  onActivated(activate)
  onDeactivated(deactivate)
  onBeforeUnmount(deactivate)
  watch(() => catalog.revision, refreshIfStale)
}
