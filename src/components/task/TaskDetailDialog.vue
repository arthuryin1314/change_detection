<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { binaryRepairHistoryRoute, classificationChangeHistoryRoute, taskActionPrefixes, taskRoutes, vectorExportResultRoute } from '@/router/taskNavigation'
import TaskPhaseSteps from '@/components/result/TaskPhaseSteps.vue'
import ChangeMappingActions from '@/components/change/ChangeMappingActions.vue'
import ChangeReportExport from '@/components/change/ChangeReportExport.vue'
import ChangeZipTaskDetails from '@/components/task/ChangeZipTaskDetails.vue'
import TaskExecutionActions from './TaskExecutionActions.vue'
import TaskRemovalDialog from './TaskRemovalDialog.vue'
import VectorExportTaskDetails from './VectorExportTaskDetails.vue'
import { useTaskPolling } from '@/composables/task/useTaskPolling'
import { useTaskCenterStore, type TaskInspection } from '@/stores/taskCenter'
import type { NotificationItem } from '@/types/notification/messages'
import type { PdfReportQuery } from '@/types/change/pdfReport'
import type { PersonalTask } from '@/types/task/center'
import { getRequestError } from '@/utils/http/apiError'
import { resultModelVersionLabels } from '@/utils/model/resultModel'
import { vectorExportReadyMessage } from '@/utils/result/vectorExport'
import { activeTask, taskKindLabels, taskPeriods, taskProgress, taskRemovalLabel, taskStatusLabels, taskTime } from '@/utils/task/display'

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
const removalLabel = computed(() => task.value === undefined ? null : taskRemovalLabel(task.value))
const exportItem = computed(() => task.value?.export_item ?? null)
const reportItem = computed(() => task.value?.report_item ?? null)
const zipItem = computed(() => task.value?.zip_item ?? null)
const reportQuery = computed<PdfReportQuery | null>(() => {
  const item = reportItem.value
  return item === null ? null : { source: item.source, result_id: item.result_id, unit: item.unit }
})
const exportMessage = computed(() => message?.operation_type === 'vector_export' ? message : null)
const title = computed(() => {
  const item = task.value
  if (item?.kind === 'pdf_report') return 'PDF 报告'
  if (item?.kind === 'change_zip') return item.title
  return item?.kind === 'vector_export' ? item.title : exportMessage.value?.title ?? '任务详情'
})
const retryUnavailableReason = computed(() => {
  const item = task.value
  const checked = inspection.value
  if (item?.status !== 'FAILED') return null
  if (checked?.updatedAt === item.updated_at && checked.target?.id === item.target?.id) return checked.retryUnavailableReason
  return item.retry_unavailable_reason
})
const versionedTask = computed(() => {
  const item = task.value
  const checked = inspection.value
  if (item === undefined) return null
  return checked?.updatedAt === item.updated_at && checked.target?.id === item.target?.id ? checked.target : item.target
})
const state = computed(() => task.value === undefined ? null : taskProgress({ ...task.value, target: versionedTask.value }))
const statusLabel = computed(() => {
  const current = task.value
  if (current === undefined) return null
  const mappingStatus = versionedTask.value?.mapping_status
  return current.kind === 'classification_change' && current.status === 'SUCCEEDED'
    && (mappingStatus === 'FAILED' || mappingStatus === 'STOPPED' || mappingStatus === 'UNVERIFIED')
    ? taskStatusLabels.PARTIAL : taskStatusLabels[current.status]
})
const classificationHistory = computed(() => {
  const target = versionedTask.value
  return task.value === undefined || target === null ? null : classificationChangeHistoryRoute(target, task.value.status)
})
const repairHistory = computed(() => versionedTask.value === null ? null : binaryRepairHistoryRoute(versionedTask.value))
const openLabel = computed(() => {
  if (task.value?.kind === 'binary_repair') {
    return repairHistory.value !== null && error.value === null ? '查看已保存结果' : null
  }
  if (reportItem.value !== null) return null
  if (exportItem.value !== null || zipItem.value !== null) return '查看来源结果'
  return task.value?.target != null ? '回到原任务' : null
})
const mappingTarget = computed(() => {
  const target = versionedTask.value
  if (target?.kind !== 'classification_change' || !target.history_available || target.result_id == null) return null
  const resultId = Number(target.result_id)
  return Number.isSafeInteger(resultId) && resultId > 0 ? { resultId, mapping: target } : null
})
const inputUnavailableReason = computed(() => {
  const item = task.value
  const checked = inspection.value
  if (item === undefined) return null
  return (checked?.updatedAt === item.updated_at && checked.target?.id === item.target?.id
    ? checked.inputUnavailableReason
    : item.input_unavailable_reason) ?? null
})
const periodRows = computed(() => task.value === undefined || task.value.status === 'CANCELLED'
  ? [] : taskPeriods(task.value.periods, task.value.status))
const attemptStatus = {
  PROCESSING: '进行中', SUCCEEDED: '已完成', PARTIAL: '部分完成', FAILED: '失败', TIMEOUT: '超时', CANCELLED: '已取消',
  STOPPING: '正在停止', STOPPED: '已停止',
}
const actionCheck = computed(() => center.actionCheck?.taskId === id ? center.actionCheck : null)

const { refresh, manualQuerying } = useTaskPolling(
  () => [id, actionCheck.value] as const,
  async ([taskId], signal) => {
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
      removed.value = failure.status === 404 || failure.status === 403 || failure.status === 410
      error.value = removed.value ? null : failure.message
      return removed.value
    }
  },
  () => !unavailable.value && reportItem.value === null && zipItem.value === null,
  () => task.value === undefined || activeTask(task.value) || error.value !== null ? 1500 : 7500,
)

async function openOriginal(action?: 'retry' | 'create') {
  const item = task.value
  if (item === undefined || navigating.value) return
  const target = item.target
  const exported = item.export_item
  const inferenceRoute = target === null || target.kind === 'pdf_report' || target.kind === 'change_zip' ? null : target.kind === 'binary_repair' ? repairHistory.value : {
    name: taskRoutes[target.kind],
    query: { task: item.id },
    ...(action === undefined ? {} : { hash: `#${taskActionPrefixes[target.kind]}-${action}` }),
  }
  const destination = zipItem.value !== null
    ? { name: 'ChangeHistory', query: { mode: 'classification', resultId: zipItem.value.result_id } }
    : exported == null ? inferenceRoute : vectorExportResultRoute(exported)
  if (destination === null) return
  navigating.value = true
  navigationError.value = false
  try {
    if (await router.push(destination)) navigationError.value = true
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
    :title="title"
    width="min(580px, calc(100vw - 24px))"
    append-to-body
    @update:model-value="emit('close')"
  >
    <section
      v-if="message !== null && exportMessage === null"
      class="task-note"
    >
      <strong>{{ message.title }}</strong>
      <time :datetime="message.created_at">{{ taskTime(message.created_at) }}</time>
      <p v-if="message.reason !== null">
        {{ message.reason }}
      </p>
    </section>
    <p
      v-else-if="exportMessage?.outcome === 'success'"
      class="task-note"
    >
      {{ vectorExportReadyMessage }}
    </p>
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
    <VectorExportTaskDetails
      v-if="exportItem !== null"
      :item="exportItem"
    />
    <ChangeReportExport
      v-else-if="reportItem !== null && reportQuery !== null"
      :query="reportQuery"
      :report-id="reportItem.id"
    />
    <ChangeZipTaskDetails
      v-else-if="zipItem !== null"
      :item="zipItem"
      :message-reason="message?.reason ?? null"
    />
    <template v-else-if="task !== undefined && state !== null">
      <header class="task-heading">
        <h3>{{ task.title }}</h3>
        <strong :class="{ 'task-error': task.status === 'FAILED' }">{{ statusLabel }}</strong>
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
        <RouterLink
          :to="{ name: 'ChangeHistory', query: { mode: 'binary', resultId: `binary:${versionedTask.result_id}` } }"
          @click="emit('navigate')"
        >
          查看已保存结果
        </RouterLink>
      </p>
      <p
        v-if="task.kind === 'binary_repair' && repairHistory === null && error === null"
        class="task-meta"
      >
        原结果已不可查看。
      </p>
      <p
        v-if="classificationHistory !== null && error === null"
        class="task-meta"
      >
        <RouterLink
          :to="classificationHistory"
          @click="emit('navigate')"
        >
          查看已保存的变化面积表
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
      <ChangeMappingActions
        v-if="mappingTarget !== null"
        :key="mappingTarget.resultId"
        :result-id="mappingTarget.resultId"
        :mapping="mappingTarget.mapping"
        :disabled="error !== null"
        @refresh="refresh"
      />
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
      <section v-if="attempts.some(attempt => attempt.status === 'FAILED' || attempt.status === 'TIMEOUT' || attempt.status === 'PARTIAL')">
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
        v-if="!unavailable && task?.kind !== 'vector_export' && task?.kind !== 'pdf_report' && task?.kind !== 'change_zip' && exportMessage === null"
        key="query-task"
        :loading="manualQuerying"
        @click="refresh"
      >
        立即查询
      </el-button>
      <TaskExecutionActions
        v-if="task !== undefined && task.kind !== 'binary_repair' && task.kind !== 'pdf_report' && task.kind !== 'change_zip'"
        :task-id="task.id"
        :attempt-no="task.current_attempt_no ?? null"
        :can-cancel="task.can_cancel === true"
        :can-stop="task.can_stop === true && error === null"
        :kind="task.kind"
      />
      <el-button
        v-if="allowRemoval && task !== undefined && removalLabel !== null"
        key="remove-task"
        type="danger"
        plain
        @click="removalTarget = task"
      >
        {{ removalLabel }}
      </el-button>
      <el-button
        v-if="versionedTask != null && versionedTask.kind !== 'binary_repair' && task?.status === 'FAILED' && versionedTask.model != null"
        key="retry-task"
        :disabled="retryUnavailableReason !== null || error !== null"
        :loading="navigating"
        @click="openOriginal('retry')"
      >
        重试原任务…
      </el-button>
      <el-button
        v-if="versionedTask != null && versionedTask.kind !== 'binary_repair' && task?.status === 'FAILED' && versionedTask.current_model?.status === 'CURRENT'"
        key="create-task"
        :disabled="inputUnavailableReason !== null || error !== null"
        :loading="navigating"
        @click="openOriginal('create')"
      >
        使用当前版本 {{ versionedTask.current_model.version }} 新建…
      </el-button>
      <el-button
        v-if="openLabel !== null"
        key="open-result"
        type="primary"
        :loading="navigating"
        @click="openOriginal()"
      >
        {{ openLabel }}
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
