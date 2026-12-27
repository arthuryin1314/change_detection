<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useProductionCatalog } from '@/composables/model/useProductionCatalog'
import { useImageCatalogSelection } from '@/composables/image/useImageCatalogSelection'
import ImageSelectionTable from '@/components/image/ImageSelectionTable.vue'
import ModelInputRequirements from '@/components/model/ModelInputRequirements.vue'
import AreaUnitSelect from '@/components/result/AreaUnitSelect.vue'
import OriginalTaskNotice from '@/components/result/OriginalTaskNotice.vue'
import TaskPhaseSteps from '@/components/result/TaskPhaseSteps.vue'
import { getOriginalTaskImage, useOriginalTask } from '@/composables/task/useOriginalTask'
import { useUsersStore } from '@/stores/users'
import type { BinaryChangeInput } from '@/types/change/binary'
import type { ImageRecord } from '@/types/image/catalog'
import { getApiErrorMessage, getPublicErrorMessage } from '@/utils/http/apiError'
import BinaryChangeResultDetail from '@/components/change/BinaryChangeResultDetail.vue'
import { useBinaryChangeTask } from './binaryChangeTask'

const router = useRouter()
const { catalog, refresh: loadModels } = useProductionCatalog('binary-change')
const { task, progress, waitSeconds, pending, submitting, refreshing, requestError, submit, refresh, reset, resume } = useBinaryChangeTask()
const progressPanel = useTemplateRef<HTMLElement>('progress-panel')
const modelId = shallowRef<number | null>(null)
const modelError = computed(() => catalog.value.status === 'error'
  ? getApiErrorMessage(catalog.value.error, '暂时无法显示可用于二值变化检测的模型，请点“重新加载模型”。') : null)
const before = shallowRef<ImageRecord | null>(null)
const after = shallowRef<ImageRecord | null>(null)
const users = useUsersStore()
function clearSelection() {
  reset()
  before.value = null
  after.value = null
  modelId.value = null
}
watch(() => users.sessionVersion, clearSelection, { flush: 'sync' })

const { taskId: originalTaskId, loading: restoringTask, error: restoreError, savedResult, savedModel, refresh: refreshOriginalTask } = useOriginalTask(
  'binary_change', async (target, signal) => {
    const original = await resume(target.id, signal)
    if (original === null || signal.aborted) return
    modelId.value = original.source.model.id
    before.value = null
    after.value = null
    const [earlier, later] = await Promise.all([
      getOriginalTaskImage(original.source.before.id, target.before_sha256, signal),
      getOriginalTaskImage(original.source.after.id, target.after_sha256, signal),
    ])
    if (!signal.aborted) {
      before.value = earlier
      after.value = later
    }
  },
)
watch(originalTaskId, clearSelection, { flush: 'sync' })

const selections = { before, after }
const acceptSelection = useImageCatalogSelection(
  ['before', 'after'],
  period => selections[period].value,
  (period, image) => { selections[period].value = image },
)

const formLocked = computed(() => submitting.value || pending.value || restoringTask.value)
const isSameRecord = computed(() => before.value !== null && after.value !== null && before.value.id === after.value.id)
const selectedModel = computed(() => catalog.value.models.find(model => model.id === modelId.value))
const modelUnavailable = computed(() => catalog.value.status === 'ready' && modelId.value !== null && selectedModel.value === undefined)
const input = computed<BinaryChangeInput | null>(() => {
  if (before.value === null || after.value === null || modelId.value === null || isSameRecord.value
    || catalog.value.status !== 'ready' || modelUnavailable.value) return null
  return { before_image_id: before.value.id, after_image_id: after.value.id, model_id: modelId.value }
})

const taskFailure = computed(() => {
  if (task.value === null || task.value.failure === null) return null
  if (task.value.failure.code === 'NO_COMMON_VALID_PIXELS') {
    return '两张影像没有能同时用于检测的区域。请选两张覆盖同一地区、重叠处都有可用数据的影像。'
  }
  return getPublicErrorMessage(task.value.failure.message) ?? '检测未完成，原因不明，请联系开发人员。'
})

function selectImage(period: 'before' | 'after', image: ImageRecord): void {
  if (formLocked.value) return
  const selection = selections[period]
  if (selection.value !== null && selection.value.id === image.id) return
  selection.value = image
  acceptSelection(image)
  reset()
}

function selectModel(id: number | null): void {
  if (formLocked.value || modelId.value === id) return
  modelId.value = id
  reset()
}

async function start(): Promise<void> {
  if (input.value === null || formLocked.value) return
  const started = await submit(input.value)
  if (started === null) return
  await nextTick()
  if (task.value === started) progressPanel.value?.scrollIntoView({ block: 'nearest' })
}

</script>

<template>
  <main class="binary-page">
    <OriginalTaskNotice
      v-if="originalTaskId !== null"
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
        <p v-if="before !== null">
          {{ before.image_name }}
        </p>
        <ImageSelectionTable
          :selected-image-id="before === null ? null : before.id"
          @select="selectImage('before', $event)"
        />
      </section>
      <section class="image-panel">
        <h2>后期影像</h2>
        <p v-if="after !== null">
          {{ after.image_name }}
        </p>
        <ImageSelectionTable
          :selected-image-id="after === null ? null : after.id"
          @select="selectImage('after', $event)"
        />
      </section>
    </div>

    <section
      class="task-panel"
      aria-label="提交检测"
    >
      <div class="task-controls">
        <label class="model-control">
          <span>检测模型与版本</span>
          <el-select
            :model-value="modelUnavailable ? null : modelId"
            :disabled="formLocked"
            :loading="catalog.status === 'loading'"
            placeholder="请选择检测模型"
            no-data-text="暂无可用的检测模型"
            @update:model-value="selectModel"
          >
            <el-option
              v-for="model in catalog.models"
              :key="model.id"
              :label="`${model.model_name} · ${model.version.version}`"
              :value="model.id"
            />
          </el-select>
        </label>
        <el-button
          type="primary"
          :disabled="input === null || formLocked"
          :loading="submitting"
          @click="start"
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
        v-if="selectedModel !== undefined"
        :version="selectedModel.version"
      />
      <p v-if="catalog.status === 'ready' && catalog.models.length === 0">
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
          <template v-if="task.cleanup_pending">
            · 系统正在完成最后的处理。
          </template>
        </p>
        <p v-if="waitSeconds !== null">
          本页已等待 {{ waitSeconds }} 秒
        </p>
        <p v-if="pending && !task.cleanup_pending">
          检测任务已提交，可以离开本页。可在“消息与任务中心”跟进，完成后可在“变化历史”查看结果。
        </p>
      </section>
      <p
        v-if="taskFailure !== null"
        role="alert"
      >
        {{ taskFailure }}
      </p>
      <div
        v-if="requestError !== null"
        role="alert"
      >
        <p>{{ requestError }}</p>
        <el-button
          v-if="pending"
          :loading="refreshing"
          @click="refresh"
        >
          刷新任务状态
        </el-button>
      </div>
    </section>

    <BinaryChangeResultDetail
      v-if="task !== null && task.status === 'SUCCEEDED' && !task.cleanup_pending"
      :task-id="task.task_id"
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
