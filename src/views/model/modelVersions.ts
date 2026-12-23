import { computed, onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { getModelBuildDiagnostics, getModelVersions, offlineModelVersion, retryModelValidation, setProductionVersion } from '@/api/model/catalog'
import { useModelCatalogStore } from '@/stores/modelCatalog'
import type { ModelBuildDiagnostics, ModelVersionSummary } from '@/types/model/catalog'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'

export function useModelVersions(modelId: number, canManage: () => boolean, forbidden: () => void, changed: () => void) {
  const modelCatalog = useModelCatalogStore()
  const productionVersionId = shallowRef<number | null>(null)
  const changing = shallowRef(false)
  const versions = shallowRef<ModelVersionSummary[]>([])
  const selectedId = shallowRef<number | null>(null)
  const diagnostics = shallowRef<ModelBuildDiagnostics | null>(null)
  const error = shallowRef<string | null>(null)
  const loading = shallowRef(false)
  const retrying = shallowRef(false)
  const needsStatusCheck = shallowRef(false)
  const selected = computed(() => versions.value.find(version => version.id === selectedId.value))
  const canRetry = computed(() => canManage() && selected.value !== undefined
    && ['BUILD_FAILED', 'VALIDATION_FAILED'].includes(selected.value.status)
    && diagnostics.value !== null && diagnostics.value.attempts.every(attempt => attempt.finished_at !== null))
  let timer: ReturnType<typeof setTimeout> | undefined
  let sequence = 0
  let stopped = false

  function handleError(cause: unknown, action?: string): void {
    const failure = getRequestError(cause, action === undefined ? '暂时无法读取模型版本状态。' : `暂时无法${action}。`)
    if (failure.notified || failure.kind === 'cancelled') return
    if (action !== undefined && isWriteOutcomeUnconfirmed(failure)) {
      needsStatusCheck.value = true
      const reason = failure.kind === 'server' ? `${failure.message}。` : ''
      error.value = `${reason}暂时无法确认${action}是否成功，请先点“刷新状态”核对当前版本。`
    } else if (action === undefined && failure.status !== 403) {
      const reason = failure.message.replace(/[。！]$/, '')
      error.value = `${reason}。请点“刷新状态”再查一次。`
    } else {
      error.value = failure.message
    }
    if (failure.status === 403) {
      diagnostics.value = null
      forbidden()
    }
  }

  async function refresh(): Promise<void> {
    clearTimeout(timer)
    const current = ++sequence
    loading.value = true
    error.value = null
    try {
      const result = await getModelVersions(modelId)
      if (current !== sequence || stopped) return
      versions.value = result.items
      productionVersionId.value = result.production_version_id
      if (!result.items.some(version => version.id === selectedId.value)) {
        selectedId.value = result.items.length === 0 ? null : result.items[0]!.id
      }
      diagnostics.value = null
      if (canManage() && selectedId.value !== null) {
        const detail = await getModelBuildDiagnostics(modelId, selectedId.value)
        if (current !== sequence || stopped) return
        diagnostics.value = detail
      }
      needsStatusCheck.value = false
      if (result.items.some(version => ['UPLOADING', 'BUILDING', 'VALIDATING'].includes(version.status))) {
        timer = setTimeout(() => { void refresh() }, 2000)
      }
    } catch (cause) {
      if (current === sequence && !stopped) handleError(cause)
    } finally {
      if (current === sequence && !stopped) loading.value = false
    }
  }

  function select(id: number): void {
    selectedId.value = id
    void refresh()
  }

  async function retry(): Promise<void> {
    if (!canRetry.value || selectedId.value === null || retrying.value || needsStatusCheck.value) return
    retrying.value = true
    error.value = null
    try {
      await retryModelValidation(modelId, selectedId.value)
      if (!stopped) await refresh()
    } catch (cause) {
      if (!stopped) handleError(cause, '重新验证')
    } finally {
      if (!stopped) retrying.value = false
    }
  }

  async function changeProduction(version: ModelVersionSummary, action: 'production' | 'offline'): Promise<void> {
    if (!canManage() || loading.value || retrying.value || changing.value || needsStatusCheck.value || version.status !== 'AVAILABLE') return
    changing.value = true
    error.value = null
    try {
      if (action === 'production') await setProductionVersion(modelId, version.id)
      else await offlineModelVersion(modelId, version.id)
      modelCatalog.refreshAfterProductionChange()
      if (!stopped) {
        changed()
        await refresh()
      }
    } catch (cause) {
      if (!stopped) handleError(cause, action === 'production' ? '切换生产版本' : '下线版本')
    } finally {
      if (!stopped) changing.value = false
    }
  }

  onMounted(refresh)
  onBeforeUnmount(() => { stopped = true; sequence += 1; clearTimeout(timer) })
  return { productionVersionId, changing, changeProduction, versions, selectedId, diagnostics, error, loading, retrying, canRetry, needsStatusCheck, refresh, retry, select }
}
