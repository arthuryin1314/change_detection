<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import { ArrowRight, Files, Picture } from '@element-plus/icons-vue'
import TaskPhaseSteps from '@/components/result/TaskPhaseSteps.vue'
import TaskExecutionActions from './TaskExecutionActions.vue'
import TaskRemovalDialog from './TaskRemovalDialog.vue'
import { useTaskPolling } from '@/composables/task/useTaskPolling'
import ChangeZipProgress from '@/components/change/ChangeZipProgress.vue'
import { useTaskCenterStore } from '@/stores/taskCenter'
import { useUsersStore } from '@/stores/users'
import { taskKinds, type PersonalTask, type TaskKind, type TaskPageQuery } from '@/types/task/center'
import { getRequestError } from '@/utils/http/apiError'
import { activeTask, taskKindLabels, taskPeriods, taskProgress, taskRemovalLabel, taskStatusLabels, taskTime } from '@/utils/task/display'

const { compact = false } = defineProps<{ compact?: boolean }>()
const emit = defineEmits<{ select: [id: number] }>()
const center = useTaskCenterStore()
const users = useUsersStore()
const statuses = [
  { value: undefined, label: '全部' }, { value: 'active', label: '进行中' },
  { value: 'complete', label: '已完成' }, { value: 'failed', label: '失败' },
] as const
const status = shallowRef<TaskPageQuery['status']>()
const kind = shallowRef<TaskKind>()
const page = shallowRef(1)
const limit = 20
const ids = shallowRef<number[] | null>(null)
const total = shallowRef(0)
const error = shallowRef<string | null>(null)
const removalTarget = shallowRef<PersonalTask | null>(null)
const query = computed<TaskPageQuery>(() => ({
  page: page.value, limit, ...(kind.value ? { kind: kind.value } : {}),
  ...(compact ? { status: 'active' } : status.value ? { status: status.value } : {}),
}))

const rows = computed(() => (ids.value ?? []).flatMap(id => {
  const task = center.task(id)
  if (task === undefined || !included(task)) return []
  return [{
    task, progress: taskProgress(task),
    periods: activeTask(task) || task.status === 'STOPPED' ? taskPeriods(task.periods, task.status) : [],
    removalLabel: taskRemovalLabel(task),
  }]
}))

function included(task: PersonalTask): boolean {
  const filter = query.value.status
  if (filter === 'active') return activeTask(task)
  if (filter === 'failed') return task.status === 'FAILED'
  if (filter === 'complete') return task.status === 'SUCCEEDED' || task.status === 'PARTIAL'
  return true
}

watch([query, () => users.sessionVersion], () => {
  ids.value = null
  error.value = null
})

const { refresh, manualQuerying } = useTaskPolling(
  () => ({ filters: query.value, session: users.sessionVersion, removed: center.unavailableTaskIds.size, action: center.actionCheck }),
  async ({ filters, session }, signal) => {
    if (!users.token) return true
    try {
      const result = await center.loadPage(filters, signal)
      if (result === null || filters !== query.value) return true
      const lastPage = Math.max(1, Math.ceil(result.total / limit))
      if (lastPage < page.value) {
        page.value = lastPage
        return true
      }
      ids.value = result.ids
      total.value = result.total
      error.value = null
      return true
    } catch (cause) {
      if (signal.aborted || session !== users.sessionVersion) return true
      const failure = getRequestError(cause, '暂时查不到任务，请稍后再试')
      if (failure.kind === 'cancelled') return true
      error.value = failure.message
      return false
    }
  },
  () => compact || !center.drawerOpen,
  () => center.activeCount > 0 || error.value !== null ? 1500 : 7500,
)

function filterByStatus(value: TaskPageQuery['status']) {
  status.value = value
  page.value = 1
}

function filterByKind(event: Event) {
  const target = event.target as HTMLSelectElement
  kind.value = taskKinds.find(value => value === target.value)
  page.value = 1
}
</script>

<template>
  <div
    v-if="!compact"
    class="task-filters"
  >
    <div
      class="status-filter"
      aria-label="按任务状态筛选"
    >
      <button
        v-for="filter in statuses"
        :key="filter.label"
        type="button"
        :aria-pressed="status === filter.value"
        @click="filterByStatus(filter.value)"
      >
        {{ filter.label }}
      </button>
    </div>
    <select
      aria-label="任务类型"
      :value="kind ?? ''"
      @change="filterByKind"
    >
      <option value="">
        全部类型
      </option>
      <option
        v-for="category in taskKinds"
        :key="category"
        :value="category"
      >
        {{ taskKindLabels[category] }}
      </option>
    </select>
  </div>
  <p
    v-if="error !== null"
    class="task-error"
    role="alert"
  >
    {{ error }}<template v-if="rows.length">
      ，显示上次查到的任务。
    </template>
    <button
      type="button"
      :disabled="manualQuerying"
      @click="refresh"
    >
      立即查询
    </button>
  </p>
  <p
    v-else-if="ids === null"
    class="task-empty"
    role="status"
  >
    正在查询任务…
  </p>
  <p
    v-else-if="rows.length === 0"
    class="task-empty"
    role="status"
  >
    {{ compact ? '暂无进行中的任务' : '暂无相关任务' }}
  </p>
  <ul
    v-if="rows.length"
    class="task-list"
  >
    <li
      v-for="{ task, progress, periods, removalLabel } in rows"
      :key="task.id"
      class="task-entry"
    >
      <button
        type="button"
        class="task-row"
        @click="emit('select', task.id)"
      >
        <span
          class="task-icon"
          :class="task.kind"
          aria-hidden="true"
        >
          <Picture v-if="task.kind === 'identification'" />
          <Files v-else />
        </span>
        <span class="task-copy">
          <span class="task-heading">
            <strong>{{ task.title }}</strong>
            <span
              class="task-tag"
              :class="task.status.toLowerCase()"
            >{{ taskStatusLabels[task.status] }}</span>
          </span>
          <span class="task-meta">{{ taskKindLabels[task.kind] }} · <time :datetime="task.created_at">{{ taskTime(task.created_at) }}</time> 提交</span>
          <ChangeZipProgress
            v-if="task.zip_item != null && activeTask(task)"
            :item="task.zip_item"
          />
          <TaskPhaseSteps
            v-else-if="activeTask(task)"
            compact
            :steps="progress.steps"
            :active="progress.active"
          />
          <span
            v-if="progress.message !== null"
            class="task-message"
            :class="{ 'task-error': task.status === 'FAILED' }"
          >{{ progress.message }}</span>
          <span
            v-for="period in periods"
            :key="period.label"
            class="task-meta"
          >
            {{ period.label }} · <template v-if="period.source">{{ period.reused ? '复用已有结果' : period.source }} · </template>
            {{ period.status }}<template v-if="period.queueLabel !== null"> · {{ period.queueLabel }}</template>
          </span>
          <span
            v-if="activeTask(task)"
            class="task-meta"
          >更新于 <time :datetime="task.updated_at">{{ taskTime(task.updated_at) }}</time></span>
        </span>
        <ArrowRight
          class="task-arrow"
          aria-hidden="true"
        />
      </button>
      <TaskExecutionActions
        :task-id="task.id"
        :attempt-no="task.current_attempt_no ?? null"
        :can-cancel="task.can_cancel === true"
        :can-stop="task.can_stop === true"
        :kind="task.kind"
      />
      <button
        v-if="!compact && removalLabel !== null"
        type="button"
        class="task-remove"
        :aria-label="`${removalLabel}，任务编号 ${task.id}`"
        @click="removalTarget = task"
      >
        {{ removalLabel }}
      </button>
    </li>
  </ul>
  <el-pagination
    v-if="!compact && total > limit"
    v-model:current-page="page"
    class="task-pagination"
    layout="prev, pager, next"
    :total="total"
    :page-size="limit"
  />
  <TaskRemovalDialog
    v-if="removalTarget !== null"
    :task="removalTarget"
    @close="removalTarget = null"
  />
</template>

<style scoped>
.task-filters, .status-filter, .task-heading {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.task-filters {
  justify-content: space-between;
  margin-block: 2px 8px;
}

.task-filters button, .task-filters select {
  border: 1px solid #e1e8f0;
  border-radius: 7px;
  color: #37506d;
  background: #fff;
  padding: 6px 10px;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.task-filters button[aria-pressed='true'] {
  color: #1856a4;
  background: #eaf3ff;
  border-color: #bfdaff;
}

.task-list {
  padding: 0;
  margin: 0;
  list-style: none;
  min-width: 0;
}

.task-entry + .task-entry {
  border-top: 1px solid #e9eef5;
}

.task-row {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  width: 100%;
  border: 0;
  background: transparent;
  text-align: left;
  color: #22354c;
  padding: 13px 5px;
  cursor: pointer;
  font: inherit;
}

.task-row:hover {
  background: #f7faff;
}

.task-entry :deep(.task-execution-button) {
  display: flex;
  margin: 0 5px 8px auto;
}

.task-remove {
  display: block;
  margin: 0 5px 8px auto;
  padding: 4px 7px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #a13a30;
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}

.task-remove:hover {
  background: #fff0ee;
}

.task-copy {
  display: grid;
  gap: 3px;
  flex: 1;
  min-width: 0;
}

.task-heading {
  justify-content: space-between;
  overflow-wrap: anywhere;
}

.task-heading strong {
  min-width: 0;
  flex: 1 1 12ch;
}

.task-tag {
  border-radius: 6px;
  padding: 2px 7px;
  color: #445c76;
  background: #edf2f7;
  font-size: 12px;
  white-space: nowrap;
}

.task-tag.running {
  color: #1857a6;
  background: #e8f2ff;
}

.task-tag.succeeded {
  color: #21734f;
  background: #e4f6ec;
}

.task-tag.failed {
  color: #a13a30;
  background: #fff0ee;
}

.task-tag.partial {
  color: #875812;
  background: #fff6dc;
}

.task-icon {
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  flex: none;
  border-radius: 8px;
  color: #256c60;
  background: #e5f4ef;
}

.task-icon.binary_change {
  color: #38649b;
  background: #eaf2ff;
}

.task-icon.classification_change {
  color: #695394;
  background: #f2edfd;
}

.task-icon svg {
  width: 19px;
  height: 19px;
}

.task-arrow {
  width: 13px;
  height: 13px;
  margin-top: 5px;
  color: #758ca7;
}

.task-meta, .task-message {
  font-size: 12px;
  overflow-wrap: anywhere;
}

.task-meta, .task-empty {
  color: #556d87;
}

.task-message {
  color: #38526f;
}

.task-error {
  color: #a13a30;
}

.task-pagination {
  justify-content: center;
  margin-top: 12px;
}
</style>
