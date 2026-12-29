<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useRouter } from 'vue-router'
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
  exportIdentificationVector,
  getIdentificationResult,
  renderIdentificationResult,
} from '@/api/identification/results'
import { useProductionCatalog } from '@/composables/model/useProductionCatalog'
import { useImageCatalogRefresh } from '@/composables/image/useImageCatalogRefresh'
import { useImageCatalogStore } from '@/stores/imageCatalog'
import { useUsersStore } from '@/stores/users'
import { getOriginalTaskImage, useOriginalTask } from '@/composables/task/useOriginalTask'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import ControlPanel from './components/ControlPanel.vue'
import { createIdentificationSession, IdentificationSessionError, IdentificationStatusUnavailableError } from './identificationSession'

defineOptions({
  name: 'IdentificationIndexView',
})

const map = shallowRef<Map | null>(null)
const router = useRouter()
const { catalog } = useProductionCatalog('land-cover')
const session = createIdentificationSession({
  getImageMap,
  queryImages,
  modelCatalog: () => catalog.value,
  createIdentificationResult,
  getIdentificationResult,
  renderIdentificationResult,
})
const sessionView = session.view
const users = useUsersStore()
const imageCatalog = useImageCatalogStore()
let selectionRevision = imageCatalog.revision
function clearSelection() {
  if (session.state.value.kind === 'destroyed') return
  session.selectImage(null)
  session.selectModel(null)
}
watch(() => users.sessionVersion, clearSelection, { flush: 'sync' })
watch(() => imageCatalog.revision, revision => {
  const id = sessionView.value.selectedImageId
  if (id === null) return
  const notice = imageCatalog.changes.get(id)
  if (notice?.kind === 'deleted') session.updateSelectedImage(null)
  else if (notice?.replacementRevision === revision) session.updateSelectedImage(null, true)
}, { flush: 'sync' })

const { taskId: originalTaskId, loading: restoringTask, error: restoreError, savedResult, savedModel, refresh: refreshOriginalTask } = useOriginalTask(
  'identification', async (target, signal) => {
    const saved = await getIdentificationResult(target.id)
    if (signal.aborted) return
    const imageId = target.image_id ?? saved.source_image_id ?? saved.source?.image.id
    const modelId = saved.source_model_id
    if (imageId == null || modelId == null) throw new IdentificationSessionError('原影像或原模型资料不足，请在任务详情核对记录。')
    const image = await getOriginalTaskImage(imageId, saved.image_content_sha256, signal)
    if (!signal.aborted) {
      selectionRevision = imageCatalog.revision
      void session.resume({ resultId: target.id, image, modelId }).catch(cause => {
        if (!signal.aborted && sessionView.value.identificationFailure === null) {
          ElMessage.warning(getRequestError(cause, '暂时无法恢复识别进度').message)
        }
      })
    }
  },
)
watch(originalTaskId, id => {
  if (id !== null) clearSelection()
}, { flush: 'sync' })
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
  if (!imagesReady.value) return
  try {
    session.selectImage(imageId)
    selectionRevision = imageCatalog.revision
  } catch (error) {
    ElMessage.error(error instanceof IdentificationSessionError ? error.message : '未能选中影像，请重新选择。')
  }
}

function handleModelSelected(modelId: number | null) {
  try {
    session.selectModel(modelId)
  } catch (error) {
    ElMessage.error(error instanceof IdentificationSessionError ? error.message : '未能选中模型，请重新选择。')
  }
}

function identify() {
  if (!imagesReady.value) return
  if (map.value === null) {
    ElMessage.warning('地图还在加载，地图显示后再点“地物识别”。')
    return
  }

  session.identify().catch(error => {
    if (sessionView.value.identificationFailure !== null) return
    if (error instanceof IdentificationStatusUnavailableError) {
      ElMessage.warning(error.message)
      return
    }
    const failure = getRequestError(error, '暂时无法完成地物识别，请稍后再点“地物识别”。')
    if (failure.notified || failure.kind === 'cancelled') return
    if (isWriteOutcomeUnconfirmed(failure)) {
      if (failure.kind === 'network') {
        ElMessage.warning('网络已断开，暂时无法确认识别任务是否已提交。已保留所选影像和模型。网络恢复后请查看“识别历史”，暂时查不到也不要重复提交。')
      } else if (failure.kind === 'server') {
        ElMessage.warning('系统故障，暂时无法确认识别任务是否已提交。已保留所选影像和模型。请联系开发人员，稍后查看“识别历史”，勿重复提交。')
      } else {
        ElMessage.warning('暂时无法确认识别任务是否已提交。选好的影像和模型都还在。请稍后查看“识别历史”，暂时查不到也不要重复提交。')
      }
    } else {
      ElMessage.error(failure.message)
    }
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
        v-if="originalTaskId !== null"
        :task-id="originalTaskId"
        :loading="restoringTask"
        :error="restoreError"
        :saved-result="savedResult"
        :saved-model="savedModel"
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
        filename-prefix="identification"
        :download-file="exportIdentificationVector"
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
      :models="sessionView.models"
      :selected-image-id="sessionView.selectedImageId"
      :selected-model-id="sessionView.selectedModelId"
      :can-identify="imagesReady && sessionView.canIdentify"
      :model-unavailable="sessionView.modelUnavailable"
      :is-identifying="sessionView.isIdentifying"
      :identification-status="sessionView.identificationStatus"
      :identification-failure="sessionView.identificationFailure"
      :can-continue-query="sessionView.canContinueQuery"
      :has-result="sessionView.hasResult"
      @select-image="handleImageSelected"
      @select-model="handleModelSelected"
      @identify="identify"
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
