import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted } from 'vue'
import { useModelCatalogStore } from '@/stores/modelCatalog'
import type { ModelBusiness } from '@/types/model/catalog'

export function useProductionCatalog(business: ModelBusiness) {
  const store = useModelCatalogStore()
  const catalog = computed(() => store.catalogs[business])
  const refresh = () => store.refresh(business)
  let unsubscribe: (() => void) | undefined

  function enter(): void {
    if (unsubscribe !== undefined) return
    unsubscribe = store.subscribe(business)
    void refresh()
  }

  function leave(): void {
    unsubscribe?.()
    unsubscribe = undefined
  }

  onMounted(enter)
  onActivated(enter)
  onDeactivated(leave)
  onBeforeUnmount(leave)
  return { catalog, refresh }
}
