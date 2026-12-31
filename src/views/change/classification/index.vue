<script setup lang="ts">
import { computed, nextTick, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useRoute, useRouter } from 'vue-router'
import { taskIdFromQuery } from '@/router/taskNavigation'
import { calculateIdentificationResultAreas } from '@/api/identification/results'
import { getImageDetails } from '@/api/image/catalog'
import { readContentVersion } from '@/api/change/classificationContract'
import {
  createChangeResult,
  getChangeResult,
  retryChangeResult,
} from '@/api/change/classification'
import { useProductionCatalog } from '@/composables/model/useProductionCatalog'
import { useImageCatalogSelection } from '@/composables/image/useImageCatalogSelection'
import { useUsersStore } from '@/stores/users'
import { usePreferencesStore } from '@/stores/preferences'
import type { ImageRecord } from '@/types/image/catalog'
import ModelInputRequirements from '@/components/model/ModelInputRequirements.vue'
import AreaUnitSelect from '@/components/result/AreaUnitSelect.vue'
import ResultVectorExport from '@/components/result/ResultVectorExport.vue'
import OriginalTaskNotice from '@/components/result/OriginalTaskNotice.vue'
import TaskExecutionActions from '@/components/task/TaskExecutionActions.vue'
import { useTaskCenterStore } from '@/stores/taskCenter'
import { getOriginalTaskImage, useOriginalTask } from '@/composables/task/useOriginalTask'
import ChangePeriodPanel from './components/ChangePeriodPanel.vue'
import ChangeMatrixPanel from './components/ChangeMatrixPanel.vue'
import ChangeReportPreview from '@/components/change/ChangeReportPreview.vue'
import { createChangeSession, type ChangePeriod } from './changeSession'
import { getRequestError } from '@/utils/http/apiError'

const usersStore = useUsersStore()
const preferences = usePreferencesStore()
const { catalog } = useProductionCatalog('land-cover')
const router = useRouter()
const route = useRoute()
const sessionApi = {
  modelCatalog: () => catalog.value,
  calculateIdentificationResultAreas,
  createChangeResult,
  retryChangeResult,
  getChangeResult,
}
const userId = computed(() => usersStore.userInfo?.id)
const createSession = () => createChangeSession(sessionApi, {
  userId: userId.value,
  taskId: taskIdFromQuery(route.query.task) ?? undefined,
})
const session = shallowRef(createSession())
const sessionView = computed(() => session.value.view.value)
const currentResult = computed(() => {
  const state = sessionView.value.change
  return 'result' in state ? state.result : undefined
})
const savedMatrixId = computed(() => currentResult.value?.matrix_status === 'READY' ? currentResult.value.result_id : null)
const reportResultId = computed(() => sessionView.value.lastSuccessfulReport?.changeResultId ?? currentResult.value?.result_id)
const taskCenter = useTaskCenterStore()
watch(() => taskCenter.actionCheck, check => {
  if (check !== null && check.taskId === sessionView.value.taskId) void session.value.refreshChange()
})
const reportPreview = ref<InstanceType<typeof ChangeReportPreview> | null>(null)
const selectionRequests = shallowRef<Partial<Record<ChangePeriod, AbortController>>>({})
const selectionErrors = shallowRef<Partial<Record<ChangePeriod, string>>>({})
const selectionPending = computed(() => Object.values(selectionRequests.value).some(controller => controller !== undefined))
const selectionError = computed(() => selectionErrors.value.before ?? selectionErrors.value.after)
const missingContentVersion = computed(() => [sessionView.value.beforeImage, sessionView.value.afterImage]
  .some(image => image !== null && readContentVersion(image.content_version) == null))
let pageActive = true
let needsSessionReset = false

function resetSession(): void {
  cancelSelections()
  selectionErrors.value = {}
  session.value.destroy()
  session.value = createSession()
}

watch(userId, () => {
  if (pageActive) resetSession()
  else {
    session.value.destroy()
    needsSessionReset = true
  }
}, { flush: 'sync' })

const { taskId: originalTaskId, loading: restoringTask, error: restoreError, savedResult, savedModel, refresh: refreshOriginalTask } = useOriginalTask(
  'classification_change', async (target, signal) => {
    const originalSession = session.value
    const { before_image_id, after_image_id, model_id, id } = target
    if (before_image_id == null || after_image_id == null || model_id == null) {
      throw new Error('原任务的影像或模型资料不足，请在任务详情核对记录。')
    }
    const [beforeImage, afterImage] = await Promise.all([
      getOriginalTaskImage(before_image_id, target.before_sha256, signal),
      getOriginalTaskImage(after_image_id, target.after_sha256, signal),
    ])
    if (!signal.aborted && originalSession === session.value) {
      const { selected_model_version_id: versionId, selected_model_version: version } = target
      await originalSession.resumeChange(id, {
        beforeImage: { ...beforeImage, content_version: target.before_image_content_version ?? beforeImage.content_version },
        afterImage: { ...afterImage, content_version: target.after_image_content_version ?? afterImage.content_version },
        modelId: model_id,
        selectedVersion: versionId == null || version == null ? undefined : { version_id: versionId, version },
      })
    }
  },
)
watch(originalTaskId, id => {
  if (id !== null || route.name === 'Change') resetSession()
}, { flush: 'sync' })

watch(() => sessionView.value.taskId, taskId => {
  if (taskId === null || originalTaskId.value === null || taskId === originalTaskId.value) return
  void router.replace({ name: 'Change', query: { task: taskId } })
})

watch([() => route.hash, () => sessionView.value.change.kind], async ([hash, kind]) => {
  if ((kind !== 'failed' && kind !== 'stopped') || (hash !== '#classification-retry' && hash !== '#classification-create')) return
  await nextTick()
  document.getElementById(hash.slice(1))?.focus()
})

const selectedModelId = computed<number | null>({
  get: () => sessionView.value.modelUnavailable ? null : sessionView.value.selectedModelId,
  set: modelId => {
    session.value.selectModel(modelId).catch(error => {
      ElMessage.error(error instanceof Error ? error.message : '未能选中模型，请重新选择。')
    })
  },
})
const selectedModel = computed(() => sessionView.value.models.find(model => model.id === selectedModelId.value))

function cancelSelections(): void {
  for (const controller of Object.values(selectionRequests.value)) controller?.abort()
  selectionRequests.value = {}
}

async function selectImage(period: ChangePeriod, image: ImageRecord): Promise<void> {
  selectionRequests.value[period]?.abort()
  selectionRequests.value = { ...selectionRequests.value, [period]: undefined }
  const currentSession = session.value
  selectionErrors.value = { ...selectionErrors.value, [period]: undefined }
  if (readContentVersion(image.content_version) != null) {
    await currentSession.selectImage(period, image)
    acceptSelection(image)
    return
  }
  const controller = new AbortController()
  selectionRequests.value = { ...selectionRequests.value, [period]: controller }
  try {
    const details = await getImageDetails(image.id, undefined, { silentError: true, signal: controller.signal })
    if (controller.signal.aborted || currentSession !== session.value) return
    if (details.id !== image.id || readContentVersion(details.content_version) == null) {
      selectionErrors.value = { ...selectionErrors.value, [period]: '暂时无法核对所选影像的内容版本，请重新选择。' }
      return
    }
    await currentSession.selectImage(period, details)
    acceptSelection(details)
  } catch (cause) {
    if (controller.signal.aborted || currentSession !== session.value) return
    const reason = getRequestError(cause, '暂时无法核对所选影像，请重新选择')
    selectionErrors.value = { ...selectionErrors.value, [period]: reason.message }
  } finally {
    if (selectionRequests.value[period] === controller) {
      selectionRequests.value = { ...selectionRequests.value, [period]: undefined }
    }
  }
}

function refresh(): void {
  void session.value.refresh()
}

function retryAreas(period: ChangePeriod): void {
  void session.value.retryAreas(period)
}

function submitChange(action: 'detectChange' | 'retryChange'): void {
  const previous = sessionView.value.change
  const startTime = performance.now()
  void session.value[action]()
  const current = sessionView.value.change
  if (current.kind === 'calculating' && current !== previous) {
    performance.mark('classification-change:submitted', { startTime, detail: { requestId: current.requestId } })
  }
}

function refreshChange(): void {
  void session.value.refresh()
}

function openReport(): void {
  if (sessionView.value.lastSuccessfulReport !== null && reportPreview.value !== null) {
    void reportPreview.value.open()
  }
}

function refreshSavedMapping(): void {
  if (pageActive && savedMatrixId.value !== null) refreshChange()
}

onMounted(() => {
  globalThis.window?.addEventListener('focus', refreshSavedMapping)
  globalThis.window?.addEventListener('online', refreshSavedMapping)
})

onActivated(() => {
  pageActive = true
  if (needsSessionReset) {
    needsSessionReset = false
    resetSession()
  }
  refreshSavedMapping()
})
onDeactivated(() => {
  pageActive = false
  cancelSelections()
  const { kind } = sessionView.value.change
  if (kind === 'calculating' || kind === 'confirming' || kind === 'partial') {
    session.value.destroy()
    needsSessionReset = true
  }
})
onBeforeUnmount(() => {
  pageActive = false
  cancelSelections()
  session.value.destroy()
  globalThis.window?.removeEventListener('focus', refreshSavedMapping)
  globalThis.window?.removeEventListener('online', refreshSavedMapping)
})

const acceptSelection = useImageCatalogSelection(
  ['before', 'after'],
  period => period === 'before' ? sessionView.value.beforeImage : sessionView.value.afterImage,
  (period, image) => session.value.updateSelectedImage(period, image),
)
</script>

<template>
  <main class="change-page">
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
      <div>
        <p class="eyebrow">
          CHANGE ANALYSIS
        </p>
        <h1>地物分类对比</h1>
        <p class="subtitle">
          选择两期影像和一个共用模型。检测时，系统会沿用已有分类结果，补做缺少的分类，再统计地物变化。
        </p>
      </div>
      <div class="page-controls">
        <el-button
          class="history-button"
          plain
          @click="router.push({ name: 'ChangeHistory', query: { mode: 'classification' } })"
        >
          变化历史
        </el-button>
        <label class="model-control">
          <span>共用识别模型</span>
          <el-select
            v-model="selectedModelId"
            :loading="sessionView.isLoadingModels"
            clearable
            :value-on-clear="null"
            placeholder="请选择模型"
          >
            <el-option
              v-for="model in sessionView.models"
              :key="model.id"
              :label="`${model.model_name} · ${model.version.version}`"
              :value="model.id"
            />
          </el-select>
        </label>
        <AreaUnitSelect />
      </div>
    </header>

    <ModelInputRequirements
      v-if="selectedModel !== undefined"
      :version="selectedModel.version"
    />

    <div class="period-grid">
      <ChangePeriodPanel
        title="变化前"
        :state="sessionView.before"
        :selected-image="sessionView.beforeImage"
        :source="sessionView.beforeFacts.source"
        :artifact-check="sessionView.beforeFacts.artifactCheck"
        :model-selected="sessionView.selectedModelId !== null"
        :query-paused="sessionView.change.kind === 'query-paused'"
        :can-query-result="sessionView.change.kind === 'confirming' || (sessionView.change.kind === 'failed' && sessionView.beforeFacts.artifactCheck !== undefined)"
        :can-detect="sessionView.canDetectChange"
        :verifying="sessionView.verification === 'checking'"
        :unit="preferences.areaUnit"
        @select="selectImage('before', $event)"
        @refresh="refresh"
        @retry-areas="retryAreas('before')"
      />
      <ChangePeriodPanel
        title="变化后"
        :state="sessionView.after"
        :selected-image="sessionView.afterImage"
        :source="sessionView.afterFacts.source"
        :artifact-check="sessionView.afterFacts.artifactCheck"
        :model-selected="sessionView.selectedModelId !== null"
        :query-paused="sessionView.change.kind === 'query-paused'"
        :can-query-result="sessionView.change.kind === 'confirming' || (sessionView.change.kind === 'failed' && sessionView.afterFacts.artifactCheck !== undefined)"
        :can-detect="sessionView.canDetectChange"
        :verifying="sessionView.verification === 'checking'"
        :unit="preferences.areaUnit"
        @select="selectImage('after', $event)"
        @refresh="refresh"
        @retry-areas="retryAreas('after')"
      />
    </div>

    <p
      v-if="sessionView.verification === 'failed'"
      role="status"
    >
      {{ sessionView.change.kind === 'failed'
        ? '暂时无法查询任务的最新状态。当前显示上次查到的失败原因，请稍后点“立即查询”。'
        : '暂时无法核对文件状态。已显示的面积仍可查看，请稍后点“重新查询”。' }}
    </p>

    <p
      v-if="sessionView.sameImageSelected"
      class="image-selection-error"
      role="alert"
    >
      两期影像不能选择同一条记录，请重新选择。
    </p>
    <p
      v-if="sessionView.modelUnavailable"
      class="model-unavailable"
      role="status"
    >
      当前无法选用原模型。提交新任务前，请选择可用模型。
    </p>
    <p
      v-if="selectionPending"
      role="status"
    >
      正在核对所选影像的内容版本…
    </p>
    <p
      v-else-if="selectionError !== undefined || missingContentVersion"
      role="alert"
    >
      {{ selectionError ?? '原选择缺少可核对的影像内容版本。新建检测前请重新选择影像。' }}
    </p>

    <ChangeMatrixPanel
      :state="sessionView.change"
      :unit="preferences.areaUnit"
      :can-detect="sessionView.canDetectChange && !selectionPending && selectionError === undefined"
      :can-retry="sessionView.canRetryChange && !selectionPending && selectionError === undefined"
      :querying="sessionView.queryingChange || sessionView.verification === 'checking'"
      :selected-version="sessionView.selectedVersion"
      :actual-model="sessionView.actualModel"
      :disposition="sessionView.disposition"
      :current-version="sessionView.currentVersion"
      :retry-unavailable-reason="sessionView.retryUnavailableReason"
      :retry-feedback="sessionView.retryFeedback"
      :input-unavailable-reason="sessionView.inputUnavailableReason"
      @detect="submitChange('detectChange')"
      @retry="submitChange('retryChange')"
      @refresh="refreshChange"
    >
      <template #task-actions>
        <TaskExecutionActions
          v-if="sessionView.taskId !== null"
          :task-id="sessionView.taskId"
          :attempt-no="sessionView.attemptNo"
          :can-cancel="sessionView.canCancel"
          :can-stop="sessionView.canStop"
          kind="classification_change"
        />
        <el-button
          v-if="savedMatrixId !== null"
          @click="router.push({ name: 'ChangeHistory', query: { mode: 'classification', resultId: savedMatrixId } })"
        >
          查看历史详情
        </el-button>
      </template>
    </ChangeMatrixPanel>
    <section
      v-if="sessionView.lastSuccessfulReport !== null"
      class="report-card"
    >
      <div>
        <p class="report-kicker">
          最近一次成功的检测结果
        </p>
        <h2>{{ sessionView.lastSuccessfulReport.beforeImageName }} → {{ sessionView.lastSuccessfulReport.afterImageName }}</h2>
        <p>结果 #{{ sessionView.lastSuccessfulReport.changeResultId }} · 检测时间 {{ sessionView.lastSuccessfulReport.detectedAt }}</p>
      </div>
      <div class="report-actions">
        <ResultVectorExport
          v-if="sessionView.lastSuccessfulReport.changeResultId !== currentResult?.result_id"
          :key="sessionView.lastSuccessfulReport.changeResultId"
          :result-id="sessionView.lastSuccessfulReport.changeResultId"
          source="classification_change"
        />
        <el-button
          type="primary"
          plain
          @click="openReport"
        >
          预览 PDF 报告
        </el-button>
      </div>
    </section>

    <ChangeReportPreview
      v-if="reportResultId !== undefined"
      ref="reportPreview"
      :result-id="reportResultId"
      :unit="preferences.areaUnit"
    />
  </main>
</template>

<style scoped>
.change-page {
  min-height: calc(100vh - 50px);
  padding: 26px;
  background: radial-gradient(circle at 90% 0, rgba(37, 99, 235, 0.09), transparent 28%), #f3f6fa;
}

.page-header {
  display: flex;
  max-width: 1500px;
  margin: 0 auto 22px;
  align-items: flex-end;
  justify-content: space-between;
  gap: 28px;
}

.eyebrow,
h1,
.subtitle {
  margin: 0;
}

.eyebrow {
  color: #2563eb;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.15em;
}

h1 {
  margin-top: 5px;
  color: #172033;
  font-size: 28px;
  line-height: 1.2;
}

.subtitle {
  margin-top: 7px;
  color: #667085;
}

.page-controls {
  display: flex;
  align-items: flex-end;
  gap: 14px;
}

.history-button {
  margin-bottom: 1px;
}

.page-controls label {
  display: grid;
  gap: 6px;
  color: #475467;
  font-size: 13px;
  font-weight: 600;
}

.page-controls .model-control :deep(.el-select) {
  width: 300px;
}

.period-grid {
  display: grid;
  max-width: 1500px;
  margin: 0 auto;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 20px;
}

.image-selection-error,
.model-unavailable {
  max-width: 1500px;
  margin: 16px auto 0;
  color: #b42318;
}

@media (max-width: 1050px) {
  .page-header {
    align-items: stretch;
    flex-direction: column;
  }

  .period-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 640px) {
  .change-page {
    padding: 16px;
  }

  .page-controls {
    align-items: stretch;
    flex-direction: column;
  }

  .page-controls label :deep(.el-select) {
    width: 100% !important;
  }
}

.report-card {
  display: flex;
  flex-wrap: wrap;
  max-width: 1500px;
  margin: 20px auto 0;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 20px;
  border: 1px solid #dbe5f0;
  border-radius: 12px;
  background: #fff;
}

.report-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-left: auto;
}

.report-card h2,
.report-card p {
  margin: 0;
}

.report-card h2 {
  margin-top: 4px;
  color: #172033;
  font-size: 18px;
}

.report-card p:last-child {
  margin-top: 6px;
  color: #667085;
  font-size: 13px;
}

.report-kicker {
  color: #2563eb;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: .1em;
}
</style>
