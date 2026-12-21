<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef } from 'vue'
import { ElMessage } from 'element-plus'
import { useRouter } from 'vue-router'
import type Map from 'ol/Map.js'
import BaseOlMap from '@/components/map/BaseOlMap.vue'
import ResultVectorExport from '@/components/result/ResultVectorExport.vue'
import MapTools from '@/components/map/MapTools.vue'
import { DEFAULT_CENTER, DEFAULT_ZOOM } from '@/utils/map/openlayers'
import { getImageDetails, queryImages } from '@/api/image/catalog'
import {
  createIdentificationResult,
  exportIdentificationVector,
  getIdentificationResult,
  renderIdentificationResult,
} from '@/api/identification/results'
import { useProductionCatalog } from '@/composables/model/useProductionCatalog'
import { useImageCatalogRefresh } from '@/composables/image/useImageCatalogRefresh'
import { useImageCatalogStore } from '@/stores/imageCatalog'
import { getApiErrorMessage } from '@/utils/http/apiError'
import ControlPanel from './components/ControlPanel.vue'
import LegendPanel from './components/LegendPanel.vue'
import {
  createIdentificationSession,
  IdentificationStatusUnavailableError,
} from './identificationSession'

defineOptions({
  name: 'IdentificationIndexView',
})

const map = shallowRef<Map | null>(null)
const router = useRouter()
const { catalog } = useProductionCatalog('land-cover')
const session = createIdentificationSession({
  queryImages,
  modelCatalog: () => catalog.value,
  createIdentificationResult,
  getIdentificationResult,
  renderIdentificationResult,
})
const sessionView = session.view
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
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '选择影像失败')
  }
}

function handleModelSelected(modelId: number | null) {
  try {
    session.selectModel(modelId)
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : '选择模型失败')
  }
}

function identify() {
  if (!imagesReady.value) return
  if (map.value === null) {
    ElMessage.warning('地图尚未初始化完成')
    return
  }

  session.identify().catch(error => {
    const message = getApiErrorMessage(error, '地物识别失败')
    if (error instanceof IdentificationStatusUnavailableError) {
      ElMessage.warning(message)
      return
    }
    ElMessage.error(message)
  })
}

const imageCatalog = useImageCatalogStore()
const imagesReady = useImageCatalogRefresh(async () => {
  const id = sessionView.value.selectedImageId
  const notice = id === null ? undefined : imageCatalog.changes.get(id)
  if (notice?.kind === 'deleted') session.updateSelectedImage(null)
  if (!await session.loadImages().catch(() => false)) return false
  if (id !== null && notice?.kind === 'updated') {
    // 新上传的记录可能把当前选择挤出下拉框的前 100 条。
    const updated = sessionView.value.images.find(image => image.id === id)
      ?? await getImageDetails(id).catch(() => null)
    if (!updated || notice !== imageCatalog.changes.get(id)
      || id !== sessionView.value.selectedImageId) return false
    session.updateSelectedImage(updated)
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
