import { computed, shallowRef, watch } from 'vue'
import { useRoute, type RouteLocationRaw } from 'vue-router'
import { getImageDetails } from '@/api/image/catalog'
import { classificationChangeHistoryRoute, taskIdFromQuery, taskRoutes } from '@/router/taskNavigation'
import { useTaskCenterStore } from '@/stores/taskCenter'
import { useUsersStore } from '@/stores/users'
import type { InferenceTaskKind, PersonalTask, TaskTarget } from '@/types/task/center'
import { getRequestError } from '@/utils/http/apiError'

export function useOriginalTask(
  kind: InferenceTaskKind,
  open: (target: TaskTarget, signal: AbortSignal) => Promise<void>,
  isAlreadyOpen?: (id: number) => boolean,
) {
  const route = useRoute()
  const users = useUsersStore()
  const center = useTaskCenterStore()
  const taskId = computed(() => route.name === taskRoutes[kind] ? taskIdFromQuery(route.query.task) : null)
  const loading = shallowRef(false)
  const error = shallowRef<string | null>(null)
  const retry = shallowRef(0)
  const authorizedTask = shallowRef<PersonalTask | null>(null)
  const savedResult = computed<RouteLocationRaw | null>(() => {
    const task = authorizedTask.value
    if (task?.target == null) return null
    const { target } = task
    if (target.kind === 'binary_change') {
      if (!target.history_succeeded && task.status !== 'SUCCEEDED') return null
      return { name: 'ChangeHistory', query: { mode: 'binary', resultId: `binary:${target.result_id ?? target.id}` } }
    }
    if (target.kind === 'classification_change') return classificationChangeHistoryRoute(target, task.status)
    if (task.status !== 'SUCCEEDED' && task.status !== 'PARTIAL') return null
    return {
      name: 'IdentificationHistory',
      query: {
        resultId: target.id,
        ...(target.request_id == null ? {} : { sourceRequest: target.request_id, sourceResult: target.id }),
      },
    }
  })
  const savedModel = computed(() => {
    const target = authorizedTask.value?.target
    return [target?.model_name, target?.model_version].filter(Boolean).join(' · ')
  })

  watch([taskId, () => users.sessionVersion, () => users.userInfo?.id, retry], async ([id], _, onCleanup) => {
    error.value = null
    loading.value = false
    authorizedTask.value = null
    if (id === null || users.userInfo === null || isAlreadyOpen?.(id)) return
    const controller = new AbortController()
    const { signal } = controller
    onCleanup(() => controller.abort())
    loading.value = true
    try {
      if (await center.loadDetail(id, signal) === null || signal.aborted) return
      const item = center.task(id)
      if (item?.kind !== kind || item.target === null) {
        error.value = '暂时无法恢复原任务，请在消息与任务中心查看详情。'
        return
      }
      authorizedTask.value = item
      await open(item.target, signal)
    } catch (cause) {
      if (!signal.aborted) {
        const failure = getRequestError(cause, '暂时无法恢复原任务，请稍后再试')
        if (failure.kind !== 'cancelled') error.value = failure.message
      }
    } finally {
      if (!signal.aborted) loading.value = false
    }
  }, { immediate: true })

  return { taskId, loading, error, savedModel, savedResult, refresh: () => { retry.value++ } }
}

export async function getOriginalTaskImage(id: number, sha256: string | null | undefined, signal: AbortSignal) {
  if (!sha256) throw new Error('原任务未记录影像版本，暂时无法核对原影像。')
  return getImageDetails(id, sha256, { signal, silentError: true })
}
