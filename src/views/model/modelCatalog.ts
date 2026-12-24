import { onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { getModelList } from '@/api/model/catalog'
import { useUsersStore } from '@/stores/users'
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
  const users = useUsersStore()
  const sessionVersion = users.sessionVersion
  let active = true
  let requestSequence = 0
  const isCurrent = (sequence: number) => active && users.sessionVersion === sessionVersion && sequence === requestSequence

  async function refresh(): Promise<void> {
    if (!isCurrent(requestSequence)) return
    const sequence = ++requestSequence
    loading.value = true
    error.value = null
    try {
      const result = await getModelList({
        page: page.value, pageSize, keyword: keyword.value,
        ...(modelType.value === null ? {} : { modelType: modelType.value }),
      })
      if (!isCurrent(sequence)) return
      items.value = result.items
      total.value = result.total
      canManage.value = result.can_manage
    } catch (cause) {
      if (!isCurrent(sequence)) return
      items.value = []
      total.value = 0
      canManage.value = false
      error.value = getApiErrorMessage(cause, '读取模型目录失败')
    } finally {
      if (isCurrent(sequence)) loading.value = false
    }
  }

  function search(value: string): void {
    if (loading.value && keyword.value === value && page.value === 1) return
    keyword.value = value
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
  onBeforeUnmount(() => { active = false })
  return { items, total, page, pageSize, modelType, canManage, loading, error, refresh, search, filter, changePage }
}
