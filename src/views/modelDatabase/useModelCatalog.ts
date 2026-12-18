import { onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { getModelList } from '@/api/model/catalog'
import type { ModelRecord, ModelType } from '@/types/model/catalog'
import { getApiErrorMessage } from '@/utils/http/apiError'

export function useModelCatalog() {
  const items = shallowRef<ModelRecord[]>([])
  const total = shallowRef(0)
  const page = shallowRef(1)
  const pageSize = 10
  const keyword = shallowRef('')
  const modelType = shallowRef<ModelType | null>(null)
  const canManage = shallowRef(false)
  const loading = shallowRef(false)
  const error = shallowRef<string | null>(null)
  let requestSequence = 0

  async function refresh(): Promise<void> {
    const sequence = ++requestSequence
    loading.value = true
    error.value = null
    try {
      const result = await getModelList({
        page: page.value, pageSize, keyword: keyword.value,
        ...(modelType.value === null ? {} : { modelType: modelType.value }),
      })
      if (sequence !== requestSequence) return
      items.value = result.items
      total.value = result.total
      canManage.value = result.can_manage
    } catch (cause) {
      if (sequence !== requestSequence) return
      items.value = []
      total.value = 0
      canManage.value = false
      error.value = getApiErrorMessage(cause, '读取模型目录失败')
    } finally {
      if (sequence === requestSequence) loading.value = false
    }
  }

  function search(value: string): void {
    keyword.value = value.trim()
    page.value = 1
    void refresh()
  }

  function filter(value: ModelType | null): void {
    modelType.value = value
    page.value = 1
    void refresh()
  }

  function changePage(value: number): void {
    page.value = value
    void refresh()
  }

  onMounted(refresh)
  onBeforeUnmount(() => { requestSequence += 1 })
  return { items, total, page, pageSize, modelType, canManage, loading, error, refresh, search, filter, changePage }
}
