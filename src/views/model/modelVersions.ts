import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import { ElMessageBox } from 'element-plus'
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

export const versionActionLabels: Record<ModelLifecycleAction, string> = {
  set_current: '设为当前版本',
  offline: '停用版本',
  restore: '恢复为当前版本',
}

export function modelLifecycleActions(version: ManagedModelVersionSummary): ModelLifecycleAction[] {
  return version.allowed_actions.filter(action => action !== 'retry_validation')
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
  const confirming = shallowRef(false)
  const statusCheck = shallowRef<'retry' | 'lifecycle' | null>(null)
  const needsStatusCheck = computed(() => statusCheck.value !== null)
  const selected = computed(() => versions.value.find(version => version.id === selectedId.value))
  const managedSelected = computed(() => showManagement.value && selected.value !== undefined && 'allowed_actions' in selected.value
    ? selected.value
    : undefined)
  const validationFailureCode = computed(() => validationCheck.value?.failureCode ?? null)
  const canRetry = computed(() => managedSelected.value !== undefined && (
    managedSelected.value.allowed_actions.includes('retry_validation') || validationCheck.value?.attemptsFinished === true
  ))
  const lockClose = computed(() => changing.value || confirming.value)
  const actionDisabled = computed(() => loading.value || retrying.value || lockClose.value || needsStatusCheck.value)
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
      if (selectedId.value === null) {
        selectedId.value = result.items.length === 0 ? null : result.items[0]!.id
      }
      validationCheck.value = null
      const version = managedSelected.value
      if (version !== undefined && !('validation_progress' in version) && ['BUILD_FAILED', 'VALIDATION_FAILED'].includes(version.status)) {
        const detail = await getModelBuildDiagnostics(modelId, version.id)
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
    const version = managedSelected.value
    if (stopped || users.sessionVersion !== session || !canRetry.value || version === undefined || actionDisabled.value) return
    retrying.value = true
    error.value = null
    try {
      const receipt = await retryModelValidation(modelId, version.id)
      if (stopped || users.sessionVersion !== session || !canManage()) return
      validationCheck.value = null
      versions.value = versions.value.map(item => item.id === version.id ? {
        ...version,
        status: receipt.status,
        availability: 'UNAVAILABLE',
        validation_status: 'PENDING',
        allowed_actions: [],
        validation_progress: {
          phase: 'QUEUED', state: 'WAITING', attempt_id: null, updated_at: null, steps: [], waiting: null, failure: null,
        },
      } : item)
      // refresh advances the sequence before awaiting, discarding any earlier read.
      await refresh()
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

  async function confirmVersionChange(version: ManagedModelVersionSummary, action: ModelLifecycleAction): Promise<void> {
    if (!showManagement.value || actionDisabled.value) return
    const label = versionActionLabels[action]
    const history = '已受理任务和历史结果保留原版本。'
    const current = versions.value.find(item => item.id === productionVersionId.value)
    const effects: Record<ModelLifecycleAction, string> = {
      set_current: `确认后，新任务将使用 ${version.version}。${current === undefined ? '' : `原版本 ${current.version} 符合条件时仍可重试原任务。`}`,
      offline: `停用 ${version.version} 后，该版本的失败任务暂时无法重试。${
        current === undefined || current.id === version.id
          ? '暂时不能用此模型新建任务，直到手动启用或恢复一个版本。'
          : `新任务继续使用当前版本 ${current.version}。`
      }`,
      restore: `文件完整且原验证仍有效时，${version.version} 将恢复为当前版本，供新任务使用，并允许符合条件的原任务手动重试。`,
    }
    confirming.value = true
    try {
      await ElMessageBox.confirm(`${effects[action]}${history}`, label, {
        type: 'warning', confirmButtonText: label, cancelButtonText: '取消',
      })
    } catch (reason) {
      if (reason === 'cancel' || reason === 'close') return
      throw reason
    } finally {
      confirming.value = false
    }
    await changeProduction(version.id, action)
  }

  onMounted(refresh)
  watch(canManage, allowed => {
    if (allowed) void refresh()
    else validationCheck.value = null
  })
  onBeforeUnmount(() => { stopped = true; sequence += 1; clearTimeout(timer) })
  return {
    productionVersionId, changing, lockClose, actionDisabled, confirmVersionChange,
    versions: visibleVersions, showManagement, managedSelected, validationFailureCode,
    error, loading, retrying, canRetry, needsStatusCheck, refresh, retry, select,
  }
}
