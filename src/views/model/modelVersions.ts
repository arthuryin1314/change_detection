import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { getModelBuildDiagnostics, getModelVersions, offlineModelVersion, restoreModelVersion, retryModelValidation, setProductionVersion } from '@/api/model/catalog'
import { useModelCatalogStore } from '@/stores/modelCatalog'
import { useUsersStore } from '@/stores/users'
import type { ManagedModelVersionSummary, ModelLifecycleAction, ModelVersionSummary } from '@/types/model/catalog'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'

const writeMessages = {
  retry: {
    failure: '未能提交重新验证请求，请稍后再点“重新验证”。',
    unconfirmed: '暂时无法确认重新验证请求是否已提交，请先点“刷新状态”核对。',
  },
  set_current: {
    failure: '未能设为当前版本，请稍后再点“设为当前版本”。',
    unconfirmed: '暂时无法确认是否已设为当前版本，请先点“刷新状态”核对。',
  },
  offline: {
    failure: '未能停用该版本，请稍后再点“停用版本”。',
    unconfirmed: '暂时无法确认是否已停用版本，请先点“刷新状态”核对。',
  },
  restore: {
    failure: '未能恢复该版本，请稍后再点“恢复为当前版本”。',
    unconfirmed: '暂时无法确认是否已恢复版本，请先点“刷新状态”核对。',
  },
}

const lifecycleRequests = {
  set_current: setProductionVersion,
  offline: offlineModelVersion,
  restore: restoreModelVersion,
}

export function useModelVersions(modelId: number, canManage: () => boolean, forbidden: () => void, changed: () => void, initialVersionId?: number) {
  const modelCatalog = useModelCatalogStore()
  const users = useUsersStore()
  const session = users.sessionVersion
  const productionVersionId = shallowRef<number | null>(null)
  const changing = shallowRef(false)
  const versions = shallowRef<(ModelVersionSummary | ManagedModelVersionSummary)[]>([])
  const visibleVersions = computed(() => canManage() ? versions.value : versions.value.filter(version => version.id === productionVersionId.value))
  const showManagement = computed(() => canManage() && versions.value.every(version => 'allowed_actions' in version))
  const selectedId = shallowRef<number | null>(initialVersionId ?? null)
  const validationCheck = shallowRef<{ failureCode: string | null; attemptsFinished: boolean } | null>(null)
  const error = shallowRef<string | null>(null)
  const loading = shallowRef(false)
  const retrying = shallowRef(false)
  const statusCheck = shallowRef<'retry' | 'lifecycle' | null>(null)
  const needsStatusCheck = computed(() => statusCheck.value !== null)
  const selected = computed(() => versions.value.find(version => version.id === selectedId.value))
  const validationFailureCode = computed(() => validationCheck.value?.failureCode ?? null)
  const canRetry = computed(() => showManagement.value && validationCheck.value?.attemptsFinished === true)
  let timer: ReturnType<typeof setTimeout> | undefined
  let sequence = 0
  let stopped = false

  function handleError(cause: unknown, action?: keyof typeof writeMessages): void {
    const messages = action === undefined ? undefined : writeMessages[action]
    const failure = getRequestError(cause, messages?.failure ?? '暂时无法读取模型版本状态。')
    if (failure.notified || failure.kind === 'cancelled') return
    if (messages !== undefined && isWriteOutcomeUnconfirmed(failure)) {
      statusCheck.value = action === 'retry' ? 'retry' : 'lifecycle'
      const reason = failure.kind === 'server' ? `${failure.message}。` : ''
      error.value = `${reason}${messages.unconfirmed}`
    } else if (messages === undefined && failure.status !== 403) {
      const reason = failure.message.replace(/[。！]$/, '')
      error.value = `${reason}。请点“刷新状态”再查一次。`
    } else {
      error.value = failure.message
    }
    if (failure.status === 403) {
      versions.value = versions.value.filter(version => version.id === productionVersionId.value)
      validationCheck.value = null
      forbidden()
    }
  }

  async function refresh(): Promise<void> {
    clearTimeout(timer)
    const current = ++sequence
    const pendingCheck = statusCheck.value
    loading.value = true
    error.value = null
    try {
      const result = await getModelVersions(modelId)
      if (current !== sequence || stopped) return
      versions.value = result.items
      productionVersionId.value = result.production_version_id
      if (pendingCheck !== null && statusCheck.value === pendingCheck) {
        statusCheck.value = null
        if (pendingCheck === 'lifecycle') {
          modelCatalog.refreshAfterProductionChange()
          changed()
        }
      }
      if (!result.items.some(version => version.id === selectedId.value)) {
        selectedId.value = result.items.length === 0 ? null : result.items[0]!.id
      }
      validationCheck.value = null
      if (showManagement.value && selected.value !== undefined && ['BUILD_FAILED', 'VALIDATION_FAILED'].includes(selected.value.status)) {
        const detail = await getModelBuildDiagnostics(modelId, selected.value.id)
        if (current !== sequence || stopped || !canManage()) return
        validationCheck.value = {
          failureCode: detail.attempts[0]?.failure?.code ?? null,
          attemptsFinished: detail.attempts.every(attempt => attempt.finished_at !== null),
        }
      }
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
    if (selectedId.value !== id) validationCheck.value = null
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
      if (!stopped) handleError(cause, 'retry')
    } finally {
      if (!stopped) retrying.value = false
    }
  }

  async function changeProduction(versionId: number, action: ModelLifecycleAction): Promise<void> {
    if (stopped || users.sessionVersion !== session || !showManagement.value || retrying.value || changing.value || needsStatusCheck.value) return
    const version = versions.value.find(item => item.id === versionId)
    if (version === undefined || !('allowed_actions' in version) || !version.allowed_actions.includes(action)) return
    changing.value = true
    error.value = null
    try {
      await lifecycleRequests[action](modelId, version.id)
      if (users.sessionVersion !== session) return
      modelCatalog.refreshAfterProductionChange()
      if (!stopped) {
        changed()
        await refresh()
      }
    } catch (cause) {
      if (!stopped) handleError(cause, action)
    } finally {
      if (!stopped) changing.value = false
    }
  }

  onMounted(refresh)
  watch(canManage, allowed => {
    if (allowed) void refresh()
    else validationCheck.value = null
  })
  onBeforeUnmount(() => { stopped = true; sequence += 1; clearTimeout(timer) })
  return { productionVersionId, changing, changeProduction, versions: visibleVersions, showManagement, selected, validationFailureCode, error, loading, retrying, canRetry, needsStatusCheck, refresh, retry, select }
}
