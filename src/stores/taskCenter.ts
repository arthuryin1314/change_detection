import { defineStore } from 'pinia'
import { shallowReactive, shallowRef, watch } from 'vue'
import { cancelQueuedTask, confirmTaskRemoval, getTaskDetail, getTaskPage, stopRunningTask } from '@/api/task/center'
import { useUsersStore } from '@/stores/users'
import type { PersonalTask, TaskAttempt, TaskPageQuery, TaskTarget } from '@/types/task/center'

interface TaskSnapshot {
  task: PersonalTask
  request: number
}

export interface TaskInspection {
  attempts: TaskAttempt[]
  updatedAt: string
  retryUnavailableReason: string | null
  inputUnavailableReason?: string | null
  target: TaskTarget | null
}

export const useTaskCenterStore = defineStore('task-center', () => {
  const users = useUsersStore()
  const snapshots = shallowReactive(new Map<number, TaskSnapshot>())
  const unavailableTaskIds = shallowReactive(new Set<number>())
  const activeCount = shallowRef(0)
  const drawerOpen = shallowRef(false)
  const selectedTaskId = shallowRef<number | null>(null)
  const actionCheck = shallowRef<{ taskId: number } | null>(null)
  let requestNumber = 0
  let countRequest = 0

  watch(() => users.sessionVersion, () => {
    snapshots.clear()
    unavailableTaskIds.clear()
    activeCount.value = 0
    drawerOpen.value = false
    selectedTaskId.value = null
    actionCheck.value = null
  }, { flush: 'sync' })

  function task(id: number): PersonalTask | undefined {
    return snapshots.get(id)?.task
  }

  function remember(task: PersonalTask, request: number): void {
    if (unavailableTaskIds.has(task.id)) return
    const current = snapshots.get(task.id)
    if (current === undefined || current.task.revision < task.revision
      || (current.task.revision === task.revision && current.request <= request)) {
      const keepPhase = current?.task.status === 'RUNNING' && task.status === 'RUNNING'
        && (task.phase === 'RECOVERING' || task.phase === 'RUNNING' && current.task.phase === 'INFERENCING')
      snapshots.set(task.id, { task: keepPhase ? { ...task, phase: current.task.phase } : task, request })
    }
  }

  async function loadPage(query: TaskPageQuery, signal?: AbortSignal): Promise<{ ids: number[]; total: number } | null> {
    const session = users.sessionVersion
    const request = ++requestNumber
    const response = await getTaskPage(query, signal)
    if (session !== users.sessionVersion || signal?.aborted) return null
    if (request > countRequest) {
      activeCount.value = response.active_count
      countRequest = request
    }
    for (const item of response.items) remember(item, request)
    return { ids: response.items.map(item => item.id), total: response.total }
  }

  async function loadDetail(id: number, signal?: AbortSignal): Promise<TaskInspection | null> {
    const session = users.sessionVersion
    const request = ++requestNumber
    const { attempts, ...item } = await getTaskDetail(id, signal)
    if (session !== users.sessionVersion || signal?.aborted) return null
    remember(item, request)
    return {
      attempts,
      updatedAt: item.updated_at,
      retryUnavailableReason: item.retry_unavailable_reason,
      inputUnavailableReason: item.input_unavailable_reason,
      target: item.target,
    }
  }

  function markTaskUnavailable(id: number): void {
    unavailableTaskIds.add(id)
    snapshots.delete(id)
  }

  function checkTask(id: number): void {
    actionCheck.value = { taskId: id }
  }

  async function cancelTask(id: number, attemptNo: number): Promise<void> {
    const session = users.sessionVersion
    try {
      await cancelQueuedTask(id, attemptNo)
    } finally {
      if (session === users.sessionVersion) checkTask(id)
    }
  }

  async function stopTask(id: number, attemptNo: number): Promise<void> {
    const session = users.sessionVersion
    const request = ++requestNumber
    try {
      const item = await stopRunningTask(id, attemptNo)
      if (session === users.sessionVersion) remember(item, request)
    } finally {
      if (session === users.sessionVersion) checkTask(id)
    }
  }

  async function removeTerminalTask(id: number, confirmationToken: string): Promise<void> {
    const session = users.sessionVersion
    await confirmTaskRemoval(id, confirmationToken)
    if (session === users.sessionVersion) markTaskUnavailable(id)
  }

  return {
    snapshots, unavailableTaskIds, activeCount, drawerOpen, selectedTaskId, actionCheck,
    task, loadPage, loadDetail, markTaskUnavailable, checkTask, removeTerminalTask, cancelTask, stopTask,
  }
})
