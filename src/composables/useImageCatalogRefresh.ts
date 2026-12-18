import {
  computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, shallowRef, watch,
} from 'vue'
import { useImageCatalogStore } from '@/stores/imageCatalog'
import { useUsersStore } from '@/stores/users'

export function useImageCatalogRefresh(refresh: () => Promise<boolean>) {
  const catalog = useImageCatalogStore()
  const users = useUsersStore()
  const session = users.sessionVersion
  let active = false
  const loadedRevision = shallowRef<number>()
  let pendingRevision: number | undefined

  async function refreshIfStale(): Promise<void> {
    const revision = catalog.revision
    if (!active || session !== users.sessionVersion) return
    if (revision === loadedRevision.value || revision === pendingRevision) return
    pendingRevision = revision
    try {
      if (await refresh() && pendingRevision === revision) loadedRevision.value = revision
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
  return computed(() => loadedRevision.value === catalog.revision)
}
