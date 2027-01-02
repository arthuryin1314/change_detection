<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { getImageDetails } from '@/api/image/catalog'
import { useProductionCatalog } from '@/composables/model/useProductionCatalog'
import { useImageCatalogSelection } from '@/composables/image/useImageCatalogSelection'
import { useInferenceImageSelection } from '@/composables/image/useInferenceImageSelection'
import ImageSelectionTable from '@/components/image/ImageSelectionTable.vue'
import ModelInputRequirements from '@/components/model/ModelInputRequirements.vue'
import AreaUnitSelect from '@/components/result/AreaUnitSelect.vue'
import OriginalTaskNotice from '@/components/result/OriginalTaskNotice.vue'
import TaskAdmissionNotice from '@/components/result/TaskAdmissionNotice.vue'
import TaskExecutionActions from '@/components/task/TaskExecutionActions.vue'
import TaskPhaseSteps from '@/components/result/TaskPhaseSteps.vue'
import { getOriginalTaskImage, useOriginalTask } from '@/composables/task/useOriginalTask'
import { taskIdFromQuery } from '@/router/taskNavigation'
import { useTaskCenterStore } from '@/stores/taskCenter'
import { useUsersStore } from '@/stores/users'
import type { BinaryChangeImageSource, BinaryChangePreparation, BinaryChangeTask } from '@/types/change/binary'
import type { ImageRecord } from '@/types/image/catalog'
import { getApiErrorMessage, getPublicErrorMessage, getRequestError } from '@/utils/http/apiError'
import { resultModelVersionLabels } from '@/utils/model/resultModel'
import { taskTime } from '@/utils/task/display'
import BinaryChangeResultDetail from '@/components/change/BinaryChangeResultDetail.vue'
import { useBinaryChangeTask } from './binaryChangeTask'
import { binarySubmissionKey, forgetBinarySubmission } from './binaryChangeSubmission'

const router = useRouter()
const route = useRoute()
const users = useUsersStore()
const taskCenter = useTaskCenterStore()
const personalTaskId = computed(() => taskIdFromQuery(route.query.task))
const { catalog, refresh: loadModels } = useProductionCatalog('binary-change')
const storageKey = computed(() => users.userInfo === null ? null : binarySubmissionKey(users.userInfo.id, personalTaskId.value))
const {
  task, submission, awaitingReceipt, progress, waitSeconds, pending, submitting, refreshing, requestError,
  submit, refresh, reset, clear, restore, resume,
} = useBinaryChangeTask(() => storageKey.value)
watch(() => taskCenter.actionCheck, check => {
  if (check !== null && check.taskId === task.value?.personal_task_id) void refresh()
})
const useTaskModel = shallowRef(false)
let catalogReadAfterTask = false
watch(task, updated => {
  catalogReadAfterTask = false
  useTaskModel.value = updated?.current_model !== undefined
}, { flush: 'sync' })
watch(catalog, updated => {
  // Only a successful catalog read started after the task response can replace its model information.
  if (updated.status === 'loading') catalogReadAfterTask = true
  if (updated.status === 'ready' && catalogReadAfterTask) useTaskModel.value = false
}, { flush: 'sync' })

const progressPanel = useTemplateRef<HTMLElement>('progress-panel')
const modelId = shallowRef<number | null>(null)
const chosenVersion = shallowRef<{ id: number; version: string } | null>(null)
const modelError = computed(() => catalog.value.status === 'error'
  ? getApiErrorMessage(catalog.value.error, '暂时无法显示可用于二值变化检测的模型，请点“重新加载模型”。') : null)
const before = shallowRef<ImageRecord | null>(null)
const after = shallowRef<ImageRecord | null>(null)
const acceptedTaskId = computed(() => {
  const id = task.value?.personal_task_id
  const receipt = submission.value
  return id != null && receipt?.accepted === true && id === receipt.acceptedPersonalTaskId ? id : null
})
const imageSelection = useInferenceImageSelection<'before' | 'after'>()
const { pending: checkingImages } = imageSelection
function clearSelection() {
  imageSelection.clear()
  reset()
  before.value = null
  after.value = null
  modelId.value = null
  chosenVersion.value = null
}
watch(() => users.sessionVersion, clearSelection, { flush: 'sync' })
function hasOpenReceipt(id: number): boolean {
  return id === acceptedTaskId.value && before.value !== null && after.value !== null
}
watch(personalTaskId, id => {
  if (id === null || !hasOpenReceipt(id)) clearSelection()
}, { flush: 'sync' })
watch([storageKey, () => users.sessionVersion], () => {
  if (route.name === 'BinaryChange' && personalTaskId.value === null) restore()
}, { immediate: true })

const { taskId: originalTaskId, loading: restoringTask, error: restoreError, savedResult, savedModel, refresh: refreshOriginalTask } = useOriginalTask(
  'binary_change', async (target, signal) => {
    const id = personalTaskId.value
    if (id === null || task.value === null && restore(id)) return
    const original = await resume(target.id, id, signal)
    if (original === null || signal.aborted) return
    modelId.value = original.source.model.id
    before.value = null
    after.value = null
    const [earlier, later] = await Promise.all([
      loadOriginalImage(original.source.before, target.before_sha256, target.before_image_content_version, signal),
      loadOriginalImage(original.source.after, target.after_sha256, target.after_image_content_version, signal),
    ])
    if (!signal.aborted) {
      before.value = earlier
      after.value = later
    }
  },
  hasOpenReceipt,
)

async function loadOriginalImage(
  image: BinaryChangeImageSource, sha256: string | null | undefined, fallbackVersion: string | null | undefined,
  signal: AbortSignal,
): Promise<ImageRecord> {
  const version = image.content_version ?? fallbackVersion
  const record = !sha256 && version != null
    ? await getImageDetails(image.id, undefined, { signal, silentError: true })
    : await getOriginalTaskImage(image.id, sha256, signal)
  if (version != null && record.content_version !== version) throw new Error('原任务影像的内容已变化，请重新选择影像。')
  return record
}

watch([() => task.value?.personal_task_id, () => submission.value?.accepted], async ([id]) => {
  const saved = submission.value
  const key = storageKey.value
  if (saved?.accepted !== true || id == null) return
  if (id === personalTaskId.value) {
    forgetBinarySubmission(key, saved.requestId)
    if (before.value === null || after.value === null) refreshOriginalTask()
    return
  }
  try {
    if (!await router.replace({ name: 'BinaryChange', query: { task: id } })) forgetBinarySubmission(key, saved.requestId)
  } catch {
    // The saved request still provides recovery if navigation fails.
  }
})

const selections = { before, after }
const acceptSelection = useImageCatalogSelection(
  ['before', 'after'],
  period => selections[period].value,
  (period, image) => { selections[period].value = image },
)

const formLocked = computed(() => submitting.value || pending.value || awaitingReceipt.value || restoringTask.value)
const isSameRecord = computed(() => before.value !== null && after.value !== null && before.value.id === after.value.id)
const visibleModelId = computed(() => modelId.value ?? submission.value?.input.model_id ?? task.value?.source.model.id ?? null)
const modelOptions = computed(() => {
  const options = catalog.value.models.map(model => ({
    id: model.id, name: model.model_name, version: model.version, requirements: model.version,
  }))
  const original = task.value
  if (!useTaskModel.value || original?.current_model === undefined) return options
  const current = original.current_model
  const otherOptions = options.filter(model => model.id !== original.source.model.id)
  if (current === null) return otherOptions
  const catalogModel = options.find(model => model.id === current.id && model.version.id === current.version_id)
  return [{
    id: current.id, name: current.name, version: { id: current.version_id, version: current.version }, requirements: catalogModel?.requirements,
  }, ...otherOptions]
})
const selectedModel = computed(() => modelOptions.value.find(model => model.id === visibleModelId.value))
const modelUnavailable = computed(() => catalog.value.status === 'ready' && visibleModelId.value !== null && selectedModel.value === undefined)
const catalogVersion = computed(() => catalog.value.status === 'ready' ? selectedModel.value?.version : undefined)
const currentVersion = computed(() => useTaskModel.value ? selectedModel.value?.version : catalogVersion.value)
const originalFailed = computed(() => task.value?.status === 'FAILED' || task.value?.status === 'TIMEOUT')
const originalCancelled = computed(() => task.value?.status === 'CANCELLED')
const originalStopped = computed(() => task.value?.status === 'STOPPED')
const beforeLabel = computed(() => before.value?.image_name ?? submission.value?.beforeName ?? task.value?.source.before.name)
const afterLabel = computed(() => after.value?.image_name ?? submission.value?.afterName ?? task.value?.source.after.name)
const beforeId = computed(() => before.value?.id ?? submission.value?.input.before_image_id ?? task.value?.source.before.id ?? null)
const afterId = computed(() => after.value?.id ?? submission.value?.input.after_image_id ?? task.value?.source.after.id ?? null)
const selectedVersion = computed(() => task.value?.selected_version ?? submission.value?.input.selected_version)
const resultTaskId = computed(() => task.value?.history_task_id ?? (task.value?.status === 'SUCCEEDED' ? task.value.task_id : null))
const originalModelStatus = computed(() => {
  const status = task.value?.original_version_status
  return status == null ? null : resultModelVersionLabels[status]
})

function describeFailure(failure: NonNullable<BinaryChangeTask['failure']>): string {
  if (failure.code === 'NO_COMMON_VALID_PIXELS') {
    return '两张影像没有能同时用于检测的区域。请选两张覆盖同一地区、重叠处都有可用数据的影像。'
  }
  return getPublicErrorMessage(failure.message) ?? '检测未完成，原因不明，请联系开发人员。'
}

const taskFailure = computed(() => task.value?.failure == null ? null : describeFailure(task.value.failure))
const failedAttempts = computed(() => task.value?.attempts?.filter(attempt => attempt.status === 'FAILED' || attempt.status === 'TIMEOUT') ?? [])
const canRetry = computed(() => task.value?.retry_original_allowed === true
  && task.value.personal_task_id != null && task.value.attempt_no != null)
const retryReason = computed(() => task.value?.retry_unavailable_reason ?? null)

function captureSelection(
  earlier: ImageRecord | BinaryChangeImageSource,
  later: ImageRecord | BinaryChangeImageSource,
  modelId: number,
  version: { id: number; version: string },
): BinaryChangePreparation {
  return {
    beforeName: 'image_name' in earlier ? earlier.image_name : earlier.name,
    afterName: 'image_name' in later ? later.image_name : later.name,
    input: {
      before_image_id: earlier.id,
      after_image_id: later.id,
      before_content_version: earlier.content_version ?? undefined,
      after_content_version: later.content_version ?? undefined,
      model_id: modelId,
      selected_version_id: version.id,
      selected_version: version.version,
    },
  }
}

function prepare(modelId: number, version: { id: number; version: string }): BinaryChangePreparation | null {
  const earlier = before.value
  const later = after.value
  if (earlier?.content_version == null || later?.content_version == null || isSameRecord.value) return null
  return captureSelection(earlier, later, modelId, version)
}

const preparation = computed(() => {
  const model = selectedModel.value
  const version = catalogVersion.value
  if (model === undefined || version === undefined) return null
  return prepare(model.id, chosenVersion.value ?? version)
})
const currentPreparation = computed(() => {
  const original = task.value
  const version = currentVersion.value
  if (original === null || version === undefined || original.input_unavailable_reason != null || restoreError.value !== null) return null
  const selected = prepare(original.source.model.id, version)
  if (selected !== null || submission.value?.accepted !== true) return selected
  const { source } = original
  if (source.before.content_version == null || source.after.content_version == null) return null
  return captureSelection(source.before, source.after, source.model.id, version)
})

watch([() => route.hash, originalFailed, originalStopped], ([hash, failed, stopped]) => {
  if ((failed || stopped) && (hash === '#binary-retry' || hash === '#binary-create')) globalThis.document?.getElementById(hash.slice(1))?.focus()
}, { flush: 'post' })

function selectImage(period: 'before' | 'after', image: ImageRecord): void {
  if (formLocked.value) return
  imageSelection.cancel(period)
  const selection = selections[period]
  if (selection.value?.id === image.id && selection.value.content_version === image.content_version) return
  if (image.content_version == null) {
    selection.value = null
    clear()
    void imageSelection.verify(period, image, verified => {
      selection.value = verified
      acceptSelection(verified)
    }, cause => {
      const failure = getRequestError(cause, '暂时无法核对所选影像，请重新选择。')
      if (!failure.notified && failure.kind !== 'cancelled') ElMessage.warning(failure.message)
    })
    return
  }
  selection.value = image
  acceptSelection(image)
  clear()
}

function selectModel(id: number | null): void {
  if (formLocked.value || modelId.value === id) return
  modelId.value = id
  chosenVersion.value = modelOptions.value.find(model => model.id === id)?.version ?? null
  clear()
}

async function start(prepared: BinaryChangePreparation | null): Promise<void> {
  if (prepared === null || formLocked.value) return
  const started = await submit(prepared)
  if (started === null) return
  await nextTick()
  if (task.value === started) progressPanel.value?.scrollIntoView({ block: 'nearest' })
}

async function retryOriginal(): Promise<void> {
  const original = task.value
  if (original?.personal_task_id == null || original.attempt_no == null || !canRetry.value || formLocked.value) return
  const { source } = original
  const originalInput = captureSelection(source.before, source.after, source.model.id, {
    id: source.model.version_id, version: source.model.version,
  })
  await submit(originalInput, {
    task_id: original.task_id,
    personal_task_id: original.personal_task_id,
    expected_attempt_no: original.attempt_no,
  })
}
</script>

<template>
  <main class="binary-page">
    <OriginalTaskNotice
      v-if="originalTaskId !== null && (originalTaskId !== acceptedTaskId || restoringTask || restoreError !== null)"
      :task-id="originalTaskId"
      :loading="restoringTask"
      :error="restoreError"
      :saved-result="savedResult"
      :saved-model="savedModel"
      @retry="refreshOriginalTask"
    />
    <header class="page-header">
      <h1>二值变化检测</h1>
      <div class="header-actions">
        <AreaUnitSelect />
        <el-button
          plain
          @click="router.push({ name: 'ChangeHistory', query: { mode: 'binary' } })"
        >
          变化历史
        </el-button>
      </div>
    </header>

    <div class="image-panels">
      <section class="image-panel">
        <h2>前期影像</h2>
        <p v-if="beforeLabel !== undefined">
          {{ beforeLabel }}
        </p>
        <ImageSelectionTable
          :selected-image-id="beforeId"
          @select="selectImage('before', $event)"
        />
      </section>
      <section class="image-panel">
        <h2>后期影像</h2>
        <p v-if="afterLabel !== undefined">
          {{ afterLabel }}
        </p>
        <ImageSelectionTable
          :selected-image-id="afterId"
          @select="selectImage('after', $event)"
        />
      </section>
    </div>

    <p
      v-if="checkingImages"
      role="status"
    >
      正在核对所选影像。
    </p>

    <section
      class="task-panel"
      aria-label="提交检测"
    >
      <div class="task-controls">
        <label class="model-control">
          <span>检测模型与版本</span>
          <el-select
            :model-value="modelUnavailable ? null : visibleModelId"
            :disabled="formLocked"
            :loading="catalog.status === 'loading'"
            placeholder="请选择检测模型"
            no-data-text="暂无可用的检测模型"
            @update:model-value="selectModel"
          >
            <el-option
              v-for="model in modelOptions"
              :key="model.id"
              :label="`${model.name} · ${model.version.version}`"
              :value="model.id"
            />
          </el-select>
        </label>
        <el-button
          v-if="!originalFailed && !originalCancelled && !originalStopped"
          type="primary"
          :disabled="preparation === null || formLocked"
          :loading="submitting"
          @click="start(preparation)"
        >
          开始检测
        </el-button>
      </div>
      <div
        v-if="modelError !== null"
        role="alert"
      >
        <p>{{ modelError }}</p>
        <el-button @click="loadModels">
          重新加载模型
        </el-button>
      </div>
      <ModelInputRequirements
        v-if="selectedModel?.requirements !== undefined"
        :version="selectedModel.requirements"
      />
      <p v-if="catalog.status === 'ready' && modelOptions.length === 0">
        目前没有可用的二值检测模型，模型启用后才能提交任务。
      </p>
      <p
        v-if="modelUnavailable"
        role="alert"
      >
        这个模型现在不能用于检测，请换一个模型。
      </p>
      <p
        v-if="isSameRecord"
        role="alert"
      >
        请选择两条不同的影像记录。
      </p>
      <p
        v-if="submitting"
        role="status"
      >
        正在提交检测任务，请留在本页等待确认。
      </p>
      <p
        v-if="awaitingReceipt && submission !== null && requestError === null"
        role="status"
      >
        正在核对原提交，请留在本页。选择时版本 {{ submission.input.selected_version }}。
      </p>
      <section
        v-if="task !== null && progress !== null"
        ref="progress-panel"
        class="task-progress"
        aria-label="检测进度"
      >
        <TaskPhaseSteps
          :steps="progress.steps"
          :active="progress.active"
          :failed="progress.failed"
        />
        <p role="status">
          {{ progress.message }} · {{ task.source.model.name }} · {{ task.source.model.version }}
          · 实际判断阈值 {{ task.source.model.threshold }}
          <template v-if="task.cleanup_pending">
            · 系统正在完成最后的处理。
          </template>
        </p>
        <p v-if="selectedVersion != null && selectedVersion !== task.source.model.version">
          选择时版本 {{ selectedVersion }}，本次按实际受理版本 {{ task.source.model.version }} 处理。
        </p>
        <p v-if="originalModelStatus !== null && resultTaskId === null">
          {{ originalModelStatus }}
        </p>
        <p v-if="waitSeconds !== null">
          本页已等待 {{ waitSeconds }} 秒
        </p>
        <TaskAdmissionNotice
          v-if="acceptedTaskId !== null"
          :task-id="acceptedTaskId"
          :processing="task.status === 'QUEUED' || task.status === 'RUNNING'"
        />
        <p v-else-if="pending && !task.cleanup_pending && task.status !== 'STOPPING'">
          检测任务已提交，可以离开本页。可在“消息与任务中心”跟进，完成后可在“变化历史”查看结果。
        </p>
        <TaskExecutionActions
          v-if="task.personal_task_id != null"
          :task-id="task.personal_task_id"
          :attempt-no="task.attempt_no ?? null"
          :can-cancel="task.can_cancel === true"
          :can-stop="task.can_stop === true && requestError === null"
          kind="binary_change"
        />
      </section>
      <p
        v-if="taskFailure !== null"
        role="alert"
      >
        {{ taskFailure }}
      </p>
      <p v-if="originalFailed && retryReason !== null">
        {{ retryReason }}
      </p>
      <section v-if="failedAttempts.length > 0">
        <h3>历史尝试</h3>
        <ol>
          <li
            v-for="attempt in failedAttempts"
            :key="attempt.attempt_no"
          >
            第 {{ attempt.attempt_no }} 次 · {{ attempt.status === 'TIMEOUT' ? '超时' : '失败' }}
            · <time :datetime="attempt.finished_at ?? attempt.started_at">{{ taskTime(attempt.finished_at ?? attempt.started_at) }}</time>
            <template v-if="attempt.failure !== null">
              · {{ describeFailure(attempt.failure) }}
            </template>
          </li>
        </ol>
      </section>
      <div
        v-if="originalFailed || originalCancelled || originalStopped"
        class="task-controls"
      >
        <el-button
          v-if="originalFailed"
          id="binary-retry"
          :disabled="!canRetry || formLocked || requestError !== null"
          :loading="submitting"
          @click="retryOriginal"
        >
          使用原版本和阈值重试
        </el-button>
        <el-button
          id="binary-create"
          :disabled="currentPreparation === null || formLocked"
          :loading="submitting"
          @click="start(currentPreparation)"
        >
          {{ currentVersion === undefined ? '当前没有可用版本' : `使用当前版本 ${currentVersion.version} 新建` }}
        </el-button>
      </div>
      <div
        v-if="requestError !== null"
        role="alert"
      >
        <p>{{ requestError }}</p>
        <el-button
          v-if="awaitingReceipt || pending || originalFailed"
          :loading="refreshing"
          @click="refresh"
        >
          {{ awaitingReceipt ? '继续查询' : '刷新任务状态' }}
        </el-button>
        <el-button
          v-else-if="originalTaskId !== null && task === null"
          :loading="restoringTask"
          @click="refreshOriginalTask"
        >
          查询原任务
        </el-button>
      </div>
    </section>

    <BinaryChangeResultDetail
      v-if="resultTaskId !== null"
      :task-id="resultTaskId"
    />
  </main>
</template>

<style scoped>
.binary-page {
  display: grid;
  align-content: start;
  gap: 18px;
  min-height: 100%;
  padding: 24px;
  background: #f4f7fb;
}

.page-header,
.header-actions,
.task-controls {
  display: flex;
  align-items: end;
  flex-wrap: wrap;
  gap: 14px;
}

.page-header {
  align-items: center;
  justify-content: space-between;
}

.page-header h1 {
  margin: 0;
  color: #0f172a;
  font-size: 28px;
}

.image-panels {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 350px), 1fr));
  gap: 18px;
}

.image-panel,
.task-panel {
  min-width: 0;
  padding: 22px;
  border: 1px solid #dbe3ee;
  border-radius: 16px;
  background: #fff;
}

.image-panel h2 {
  margin: 0 0 8px;
  color: #0f172a;
  font-size: 18px;
}

.task-panel [role='alert'] {
  color: var(--el-color-danger-dark-2);
}

.task-progress {
  margin-top: 18px;
  padding: 16px;
  border: 1px solid #e5eaf1;
  border-radius: 10px;
  background: #f8fafc;
  color: #344054;
}

.task-progress :deep(.el-step__title) {
  font-size: 13px;
  line-height: 1.5;
}

.task-progress p {
  margin: 10px 0 0;
}

.model-control {
  display: grid;
  gap: 6px;
  width: min(100%, 260px);
  color: #475569;
  font-size: 14px;
}
</style>
