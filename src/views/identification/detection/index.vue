<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useRoute, useRouter } from 'vue-router'
import type Map from 'ol/Map.js'
import BaseOlMap from '@/components/map/BaseOlMap.vue'
import LegendPanel from '@/components/identification/LegendPanel.vue'
import ResultVectorExport from '@/components/result/ResultVectorExport.vue'
import OriginalTaskNotice from '@/components/result/OriginalTaskNotice.vue'
import MapTools from '@/components/map/MapTools.vue'
import { DEFAULT_CENTER, DEFAULT_ZOOM } from '@/utils/map/openlayers'
import { getImageDetails, getImageMap, queryImages } from '@/api/image/catalog'
import {
  createIdentificationResult,
  getIdentificationRequest,
  getIdentificationResult,
  renderIdentificationResult,
  retryIdentificationResult,
} from '@/api/identification/results'
import { useProductionCatalog } from '@/composables/model/useProductionCatalog'
import { useImageCatalogRefresh } from '@/composables/image/useImageCatalogRefresh'
import { useImageMapPublication } from '@/composables/image/useImageMapPublication'
import { useInferenceImageSelection } from '@/composables/image/useInferenceImageSelection'
import { useImageCatalogStore } from '@/stores/imageCatalog'
import { useTaskCenterStore } from '@/stores/taskCenter'
import { useUsersStore } from '@/stores/users'
import { useOriginalTask } from '@/composables/task/useOriginalTask'
import { getRequestError } from '@/utils/http/apiError'
import ControlPanel from './components/ControlPanel.vue'
import { createIdentificationSession, IdentificationSessionError } from './identificationSession'
import { identificationSubmissionStorage } from './identificationSubmission'
import type { IdentificationLookup } from './identificationProgress'

defineOptions({
  name: 'IdentificationIndexView',
})

const map = shallowRef<Map | null>(null)
const router = useRouter()
const route = useRoute()
const historyResultId = computed(() => {
  const id = route.query.resultId
  return route.name === 'Identification' && typeof id === 'string' && /^[\w-]{1,120}$/.test(id) ? id : null
})
const storageScope = computed(() => {
  if (typeof route.query.task === 'string') return `task:${route.query.task}`
  return historyResultId.value === null ? undefined : `result:${historyResultId.value}`
})
const users = useUsersStore()
const taskCenter = useTaskCenterStore()
const { catalog } = useProductionCatalog('land-cover')
const session = createIdentificationSession({
  getImageMap,
  getImageDetails,
  queryImages,
  modelCatalog: () => catalog.value,
  createIdentificationResult,
  getIdentificationRequest,
  getIdentificationResult,
  retryIdentificationResult,
  renderIdentificationResult,
}, undefined, () => identificationSubmissionStorage(users.userInfo?.id, storageScope.value))
const sessionView = session.view
watch(() => taskCenter.actionCheck, check => {
  if (check !== null && check.taskId === sessionView.value.task.taskId) {
    if (sessionView.value.canContinueQuery) observeIdentification(session.identify())
    else session.queryNow()
  }
})
useImageMapPublication(
  () => sessionView.value.selectedImage,
  image => session.updateSelectedImage(image), reason => session.updateSelectedImage(null, false, reason),
)
const imageCatalog = useImageCatalogStore()
const imageSelection = useInferenceImageSelection<'original'>()
const { pending: checkingImage } = imageSelection
let selectionRevision = imageCatalog.revision
function clearSelection() {
  imageSelection.clear()
  if (session.state.value.kind === 'destroyed') return
  session.reset()
}
watch(() => users.sessionVersion, clearSelection, { flush: 'sync' })
watch(() => imageCatalog.revision, revision => {
  const id = sessionView.value.selectedImageId
  if (id === null) return
  const notice = imageCatalog.changes.get(id)
  if (notice?.kind === 'deleted') session.updateSelectedImage(null)
  else if (notice?.replacementRevision === revision) session.updateSelectedImage(null, true)
}, { flush: 'sync' })

let openedFromSnapshot = false
const { taskId: originalTaskId, loading: restoringTask, error: restoreError, savedResult, savedModel, refresh: refreshOriginalTask } = useOriginalTask(
  'identification', async (target, signal) => {
    if (!openedFromSnapshot) await openSavedIdentification({
      resultId: target.id, requestId: target.request_id ?? undefined, taskId: originalTaskId.value ?? undefined,
    }, signal)
  },
)
const visibleTaskId = computed(() => sessionView.value.task.taskId ?? originalTaskId.value)
watch([originalTaskId, historyResultId], clearSelection, { flush: 'sync' })
watch(() => sessionView.value.task.taskId, async nextTaskId => {
  const previousScope = storageScope.value
  const userId = users.userInfo?.id
  if (nextTaskId === null || previousScope === undefined || userId === undefined) return
  const nextScope = `task:${nextTaskId}`
  if (previousScope === nextScope) return
  const previous = identificationSubmissionStorage(userId, previousScope)
  const accepted = previous.read()
  if (accepted?.resultId === undefined) return
  identificationSubmissionStorage(userId, nextScope).write(accepted)
  try {
    if (!await router.replace({ name: 'Identification', query: { task: nextTaskId } })
      && previous.read()?.requestId === accepted.requestId) {
      previous.remove()
    }
  } catch (error) {
    if (users.userInfo?.id === userId && storageScope.value === previousScope) {
      ElMessage.warning(getRequestError(error, '新任务已受理。当前页面地址暂未更新，可以在任务中心打开新任务。').message)
    }
  }
})
watch([originalTaskId, historyResultId, () => users.userInfo?.id, () => users.sessionVersion], ([taskId, savedId], _, onCleanup) => {
  openedFromSnapshot = false
  if (users.userInfo === null || route.name !== 'Identification') return
  openedFromSnapshot = session.hasSavedSubmission()
  if (openedFromSnapshot) {
    observeIdentification(session.restore())
  } else if (taskId === null && savedId !== null) {
    const controller = new AbortController()
    onCleanup(() => controller.abort())
    void openSavedIdentification({ resultId: savedId }, controller.signal).catch(cause => {
      if (!controller.signal.aborted) ElMessage.warning(getRequestError(cause, '暂时无法打开这条识别记录。').message)
    })
  }
}, { immediate: true })
watch([() => route.hash, () => sessionView.value.task.failed, () => sessionView.value.task.endedByUser], ([hash, failed, endedByUser]) => {
  if ((failed || endedByUser) && (hash === '#identification-retry' || hash === '#identification-create')) {
    globalThis.document?.getElementById(hash.slice(1))?.focus()
  }
}, { flush: 'post' })

async function openSavedIdentification(target: IdentificationLookup, signal: AbortSignal) {
  const original = await session.loadSaved(target, signal)
  if (original === null || signal.aborted) return
  selectionRevision = imageCatalog.revision
  observeIdentification(session.resume(original))
}
const resultId = computed(() => {
  const state = session.state.value
  return state.kind === 'result' ? state.resultId : null
})
const resultOpacity = computed({
  get: () => sessionView.value.resultOpacity,
  set: session.setResultOpacity,
})
const checkedLegends = computed({
  get: () => sessionView.value.checkedLegends,
  set: session.setCheckedLegends,
})

function handleMapReady(mapInstance: Map) {
  map.value = mapInstance
  session.attachMap(mapInstance)
}

function handleMapDestroyed() {
  session.destroy()
  map.value = null
}

function handleImageSelected(imageId: number | null) {
  if (!imagesReady.value || sessionView.value.submissionUnconfirmed) return
  imageSelection.cancel('original')
  try {
    const image = sessionView.value.images.find(item => item.id === imageId)
    if (image !== undefined && image.content_version == null) {
      session.selectImage(null)
      void imageSelection.verify('original', image, verified => {
        session.selectImage(verified.id, verified)
        selectionRevision = imageCatalog.revision
      }, cause => {
        const failure = getRequestError(cause, '暂时无法核对所选影像，请重新选择。')
        if (!failure.notified && failure.kind !== 'cancelled') ElMessage.warning(failure.message)
      })
      return
    }
    session.selectImage(imageId)
    selectionRevision = imageCatalog.revision
  } catch (error) {
    ElMessage.error(error instanceof IdentificationSessionError ? error.message : '未能选中影像，请重新选择。')
  }
}

function handleModelSelected(modelId: number | null) {
  if (sessionView.value.submissionUnconfirmed) return
  try {
    session.selectModel(modelId)
  } catch (error) {
    ElMessage.error(error instanceof IdentificationSessionError ? error.message : '未能选中模型，请重新选择。')
  }
}

function identify() {
  if (!sessionView.value.canContinueQuery && (!imagesReady.value || checkingImage.value
    || sessionView.value.selectedImage?.content_version == null)) return
  if (map.value === null) {
    ElMessage.warning('地图还在加载，地图显示后再点“地物识别”。')
    return
  }

  observeIdentification(session.identify())
}

function observeIdentification(operation: Promise<string | null>) {
  void operation.catch(error => {
    if (sessionView.value.identificationFailure !== null) return
    const failure = getRequestError(error, '暂时无法完成地物识别，请核对当前选择后再试。')
    if (failure.notified || failure.kind === 'cancelled') return
    ElMessage.error(failure.message)
  })
}

const imagesReady = useImageCatalogRefresh(async () => {
  const id = sessionView.value.selectedImageId
  const notice = id === null ? undefined : imageCatalog.changes.get(id)
  if (!await session.loadImages().catch(() => false)) return false
  if (id !== null && notice?.kind === 'updated') {
    // 新上传的记录可能把当前选择挤出下拉框的前 100 条。
    const updated = sessionView.value.images.find(image => image.id === id)
      ?? await getImageDetails(id).catch(() => null)
    if (!updated || notice !== imageCatalog.changes.get(id)
      || id !== sessionView.value.selectedImageId) return false
    const warning = session.updateSelectedImage(updated, notice.replacementRevision > selectionRevision)
    if (warning !== null) ElMessage.warning(warning)
  }
  return true
})

onBeforeUnmount(() => {
  session.destroy()
  map.value = null
})
</script>
<template>
  <div class="map-wrap">
    <div class="header">
      <OriginalTaskNotice
        v-if="visibleTaskId !== null"
        :task-id="visibleTaskId"
        :loading="restoringTask"
        :error="visibleTaskId === originalTaskId ? restoreError : null"
        :saved-result="visibleTaskId === originalTaskId ? savedResult : null"
        :saved-model="visibleTaskId === originalTaskId && sessionView.task.pendingVersion === null ? savedModel : ''"
        @retry="refreshOriginalTask"
      />
      <el-button
        plain
        @click="router.push({ name: 'IdentificationHistory' })"
      >
        识别历史
      </el-button>
      <ResultVectorExport
        v-if="resultId !== null"
        :key="resultId"
        :result-id="resultId"
        source="identification"
      />
    </div>
    <BaseOlMap
      class="map-container"
      scene="identification"
      :initial-center="DEFAULT_CENTER"
      :initial-zoom="DEFAULT_ZOOM"
      @ready="handleMapReady"
      @destroyed="handleMapDestroyed"
    />
    <div
      v-if="sessionView.previewError !== null"
      class="preview-error"
      role="alert"
    >
      {{ sessionView.previewError }}
      <el-button
        v-if="sessionView.canRetryPreview"
        link
        @click="session.retryPreview"
      >
        重试原图
      </el-button>
    </div>
    <p
      v-else-if="sessionView.previewLoading"
      class="result-refresh original-map-loading"
      role="status"
    >
      原图已保存，图层加载中…
    </p>
    <div
      v-if="sessionView.renderError !== null"
      class="preview-error result-error"
      role="alert"
    >
      {{ sessionView.renderError }}
      <span v-if="sessionView.showingPrevious">地图仍显示上次选择。</span>
      <el-button
        link
        :loading="sessionView.rendering"
        @click="session.retryRendering"
      >
        重试分类图
      </el-button>
    </div>
    <p
      v-else-if="sessionView.hasResult && sessionView.rendering"
      class="result-refresh"
      role="status"
    >
      正在更新分类图<span v-if="sessionView.showingPrevious">，地图暂时显示上次选择</span>。
    </p>
    <ControlPanel
      :images="sessionView.images"
      :images-ready="imagesReady"
      :image-checking="checkingImage"
      :models="sessionView.models"
      :selected-image-id="sessionView.selectedImageId"
      :selected-model-id="sessionView.selectedModelId"
      :can-identify="(sessionView.canContinueQuery || (imagesReady && !checkingImage && sessionView.selectedImage?.content_version != null)) && sessionView.canIdentify"
      :model-unavailable="sessionView.modelUnavailable"
      :is-identifying="sessionView.isIdentifying"
      :identification-status="sessionView.identificationStatus"
      :identification-failure="sessionView.identificationFailure"
      :can-continue-query="sessionView.canContinueQuery"
      :submission-unconfirmed="sessionView.submissionUnconfirmed"
      :has-result="sessionView.hasResult"
      :task="sessionView.task"
      @select-image="handleImageSelected"
      @select-model="handleModelSelected"
      @identify="identify"
      @retry-original="observeIdentification(session.retryOriginal())"
      @create-current="observeIdentification(session.createWithCurrentVersion())"
      @query-now="session.queryNow"
      @refresh-original="observeIdentification(session.refreshOriginal())"
      @clear-result="session.clearResult"
    />
    <div class="right-panel-stack">
      <LegendPanel
        v-model:opacity="resultOpacity"
        v-model:checked-legends="checkedLegends"
        :has-result="sessionView.hasResult"
      />
      <MapTools
        :map-instance="map"
        :initial-center="sessionView.imageCenter"
        :initial-zoom="sessionView.imageZoom"
      />
    </div>
  </div>
</template>
<style scoped>
.preview-error {
  position: absolute;
  bottom: 24px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 12;
  padding: 8px 12px;
  background: white;
  color: var(--el-color-danger);
}

.result-error {
  bottom: 64px;
}

.result-refresh {
  position: absolute;
  bottom: 64px;
  left: 50%;
  z-index: 12;
  margin: 0;
  padding: 8px 12px;
  transform: translateX(-50%);
  background: white;
  color: #344054;
}

.original-map-loading {
  bottom: 24px;
  pointer-events: none;
}

.map-wrap {
  position: relative;
  width: 100%;
  height: calc(100vh - 50px);
}

.map-container {
  width: 100%;
  height: calc(100% - 50px);
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 16px;
  height: 50px;
  background-color: #1d283a;
}

.right-panel-stack {
  position: absolute;
  top: 60px;
  right: 12px;
  z-index: 10;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 12px;
}

.right-panel-stack :deep(.maptools) {
  position: static;
  top: auto;
  right: auto;
}
</style>
