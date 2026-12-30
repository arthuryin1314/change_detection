<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { taskActionPrefixes, taskRoutes } from '@/router/taskNavigation'
import TaskPhaseSteps from '@/components/result/TaskPhaseSteps.vue'
import TaskRemovalDialog from './TaskRemovalDialog.vue'
import { useTaskPolling } from '@/composables/task/useTaskPolling'
import { useTaskCenterStore, type TaskInspection } from '@/stores/taskCenter'
import type { NotificationItem } from '@/types/notification/messages'
import type { PersonalTask } from '@/types/task/center'
import { getRequestError } from '@/utils/http/apiError'
import { resultModelVersionLabels } from '@/utils/model/resultModel'
import { activeTask, taskKindLabels, taskPeriods, taskProgress, taskStatusLabels, taskTime } from '@/utils/task/display'

const { id, message, allowRemoval = false } = defineProps<{ id: number; message: NotificationItem | null; allowRemoval?: boolean }>()
const emit = defineEmits<{ close: []; navigate: [] }>()
const router = useRouter()
const center = useTaskCenterStore()
const inspection = shallowRef<TaskInspection | null>(null)
const attempts = computed(() => inspection.value?.attempts ?? [])
const error = shallowRef<string | null>(null)
const navigating = shallowRef(false)
const navigationError = shallowRef(false)
const removed = shallowRef(false)
const removalTarget = shallowRef<PersonalTask | null>(null)
const unavailable = computed(() => removed.value || center.unavailableTaskIds.has(id))
const task = computed(() => inspection.value === null || unavailable.value ? undefined : center.task(id))
const retryUnavailableReason = computed(() => {
  const item = task.value
  const checked = inspection.value
  if (item?.status !== 'FAILED') return null
  if (checked?.updatedAt === item.updated_at && checked.target?.id === item.target?.id) return checked.retryUnavailableReason
  return item.retry_unavailable_reason
})
const state = computed(() => task.value === undefined ? null : taskProgress(task.value))
const versionedTask = computed(() => {
  const item = task.value
  const checked = inspection.value
  if (item === undefined) return null
  return checked?.updatedAt === item.updated_at && checked.target?.id === item.target?.id ? checked.target : item.target
})
const inputUnavailableReason = computed(() => {
  const item = task.value
  const checked = inspection.value
  if (item === undefined) return null
  return (checked?.updatedAt === item.updated_at && checked.target?.id === item.target?.id
    ? checked.inputUnavailableReason
    : item.input_unavailable_reason) ?? null
})
const periodRows = computed(() => taskPeriods(task.value?.periods ?? null))
const attemptStatus = { PROCESSING: '进行中', SUCCEEDED: '已完成', FAILED: '失败', TIMEOUT: '超时' }

const { refresh, manualQuerying } = useTaskPolling(() => id, async (taskId, signal) => {
  try {
    const result = await center.loadDetail(taskId, signal)
    if (result === null || taskId !== id) return true
    inspection.value = result
    removed.value = false
    error.value = null
    return true
  } catch (cause) {
    if (signal.aborted || taskId !== id) return true
    const failure = getRequestError(cause, '暂时查不到任务详情，请稍后再试')
    if (failure.kind === 'cancelled') return true
    removed.value = failure.status === 404 || failure.status === 403
    error.value = removed.value ? null : failure.message
    return removed.value
  }
}, () => !unavailable.value, () => task.value === undefined || activeTask(task.value) || error.value !== null ? 1500 : 7500)

async function openOriginal(action?: 'retry' | 'create') {
  const item = task.value
  if (item?.target == null || navigating.value) return
  navigating.value = true
  navigationError.value = false
  try {
    // The destination rechecks task ownership and uses its canonical business reference.
    if (await router.push({
      name: taskRoutes[item.kind],
      query: { task: item.id },
      ...(action === undefined ? {} : { hash: `#${taskActionPrefixes[item.kind]}-${action}` }),
    })) navigationError.value = true
    else emit('navigate')
  } catch {
    navigationError.value = true
  } finally {
    navigating.value = false
  }
}
</script>

<template>
  <el-dialog
    :model-value="true"
    title="任务详情"
    width="min(580px, calc(100vw - 24px))"
    append-to-body
    @update:model-value="emit('close')"
  >
    <section
      v-if="message !== null"
      class="task-note"
    >
      <strong>{{ message.title }}</strong>
      <time :datetime="message.created_at">{{ taskTime(message.created_at) }}</time>
      <p v-if="message.reason !== null">
        {{ message.reason }}
      </p>
    </section>
    <p
      v-if="unavailable || error !== null"
      class="task-error"
      role="alert"
    >
      {{ unavailable ? '对应任务已不可查看。' : error }}<template v-if="task !== undefined">
        ，以下为上次查到的进度。
      </template>
    </p>
    <p
      v-else-if="task === undefined"
      role="status"
    >
      正在查询任务详情…
    </p>
    <template v-if="task !== undefined && state !== null">
      <header class="task-heading">
        <h3>{{ task.title }}</h3>
        <strong :class="{ 'task-error': task.status === 'FAILED' }">{{ taskStatusLabels[task.status] }}</strong>
      </header>
      <p class="task-meta">
        {{ taskKindLabels[task.kind] }} · <time :datetime="task.created_at">{{ taskTime(task.created_at) }}</time> 提交
      </p>
      <p
        v-if="versionedTask?.model != null"
        class="task-meta"
      >
        实际受理模型 {{ [versionedTask.model.name, versionedTask.model.version].filter(Boolean).join(' · ') }}
        · {{ resultModelVersionLabels[versionedTask.model.status] }}
        <template v-if="versionedTask.threshold != null">
          · 实际判断阈值 {{ versionedTask.threshold }}
        </template>
      </p>
      <p
        v-else-if="versionedTask?.model_version"
        class="task-meta"
      >
        实际受理模型 {{ [versionedTask.model_name, versionedTask.model_version].filter(Boolean).join(' · ') }}
        <template v-if="versionedTask.threshold != null">
          · 实际判断阈值 {{ versionedTask.threshold }}
        </template>
      </p>
      <p
        v-if="versionedTask?.selected_model_version && versionedTask.selected_model_version !== (versionedTask.model?.version ?? versionedTask.model_version)"
        class="task-meta"
      >
        选择时版本为 {{ versionedTask.selected_model_version }}，任务已按实际受理版本处理。
      </p>
      <p
        v-if="versionedTask?.kind === 'binary_change' && versionedTask.history_succeeded && versionedTask.result_id != null"
        class="task-meta"
      >
        <RouterLink :to="{ name: 'ChangeHistory', query: { mode: 'binary', resultId: `binary:${versionedTask.result_id}` } }">
          查看已保存结果
        </RouterLink>
      </p>
      <section
        class="task-note"
        aria-label="当前进度"
      >
        <strong>{{ task.status === 'FAILED' ? '失败原因' : task.status === 'QUEUED' ? '等待原因' : '当前进度' }}</strong>
        <TaskPhaseSteps
          :steps="state.steps"
          :active="state.active"
          :failed="task.status === 'FAILED'"
        />
        <p role="status">
          {{ state.message }}
        </p>
        <small>最近更新 <time :datetime="task.updated_at">{{ taskTime(task.updated_at) }}</time></small>
      </section>
      <dl
        v-if="periodRows.length"
        class="periods"
      >
        <div
          v-for="period in periodRows"
          :key="period.label"
          class="task-note"
        >
          <dt>{{ period.label }}</dt>
          <dd v-if="period.source">
            {{ period.source }}
          </dd>
          <dd>
            {{ period.status }}<template v-if="period.queueLabel !== null">
              · {{ period.queueLabel }}
            </template>
          </dd>
          <dd
            v-if="period.reason"
            class="task-error"
          >
            {{ period.reason }}
          </dd>
        </div>
      </dl>
      <p
        v-if="task.legacy_unverified"
        class="task-meta"
      >
        此旧记录的任务关系待核实。
      </p>
      <p
        v-if="retryUnavailableReason !== null"
        class="task-meta"
      >
        {{ retryUnavailableReason }}
      </p>
      <p
        v-if="inputUnavailableReason !== null && inputUnavailableReason !== retryUnavailableReason"
        class="task-meta"
      >
        {{ inputUnavailableReason }}
      </p>
      <section v-if="attempts.some(attempt => attempt.status === 'FAILED' || attempt.status === 'TIMEOUT')">
        <h4>历史尝试</h4>
        <ol class="task-attempts">
          <li
            v-for="attempt in attempts"
            :key="attempt.number"
            class="task-note"
          >
            <strong>第 {{ attempt.number }} 次 · {{ attemptStatus[attempt.status] }}</strong>
            <time :datetime="attempt.finished_at ?? attempt.started_at">{{ taskTime(attempt.finished_at ?? attempt.started_at) }}</time>
            <p
              v-if="attempt.failure_reason !== null"
              class="task-error"
            >
              {{ attempt.failure_reason }}
            </p>
          </li>
        </ol>
      </section>
    </template>
    <p
      v-if="navigationError"
      role="alert"
      class="task-error"
    >
      暂时无法打开原任务，请稍后再试。
    </p>
    <template #footer>
      <el-button @click="emit('close')">
        关闭
      </el-button>
      <el-button
        v-if="!unavailable"
        :loading="manualQuerying"
        @click="refresh"
      >
        立即查询
      </el-button>
      <el-button
        v-if="allowRemoval && task?.status === 'FAILED'"
        type="danger"
        plain
        @click="removalTarget = task"
      >
        移除失败记录
      </el-button>
      <el-button
        v-if="versionedTask != null && task?.status === 'FAILED' && versionedTask.model != null"
        :disabled="retryUnavailableReason !== null || error !== null"
        :loading="navigating"
        @click="openOriginal('retry')"
      >
        重试原任务…
      </el-button>
      <el-button
        v-if="versionedTask != null && task?.status === 'FAILED' && versionedTask.current_model?.status === 'CURRENT'"
        :disabled="inputUnavailableReason !== null || error !== null"
        :loading="navigating"
        @click="openOriginal('create')"
      >
        使用当前版本 {{ versionedTask.current_model.version }} 新建…
      </el-button>
      <el-button
        v-if="task?.target != null"
        type="primary"
        :loading="navigating"
        @click="openOriginal()"
      >
        回到原任务
      </el-button>
    </template>
  </el-dialog>
  <TaskRemovalDialog
    v-if="removalTarget !== null"
    :task="removalTarget"
    @close="removalTarget = null"
    @removed="emit('close')"
  />
</template>

<style scoped>
.task-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
}

.task-heading h3 {
  margin: 0;
  color: #24354e;
  overflow-wrap: anywhere;
}

.task-meta, .task-note small, .task-note > time {
  color: #536982;
  font-size: 13px;
}

.task-note {
  display: grid;
  gap: 8px;
  padding: 12px;
  margin: 8px 0;
  border-radius: 8px;
  background: #f4f8fd;
  overflow-wrap: anywhere;
}

.task-note :deep(.el-step__title) {
  font-size: 12px;
  line-height: 1.4;
}

.task-note p, .periods dd {
  margin: 0;
}

.periods {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
}

.periods dt {
  font-weight: 600;
}

.task-error {
  color: #a13a30;
}

.task-attempts {
  padding: 0;
  list-style: none;
}
</style>
