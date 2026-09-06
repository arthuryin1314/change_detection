<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { isAxiosError } from 'axios'
import { ElMessage } from 'element-plus'
import type Map from 'ol/Map.js'
import BaseOlMap from '@/components/map/BaseOlMap.vue'
import MapTools from '@/components/map/MapTools.vue'
import { DEFAULT_CENTER, DEFAULT_ZOOM } from '@/components/map/openlayers'
import { queryImages } from '@/api/images'
import {
  createIdentificationResult,
  getIdentificationResult,
  renderIdentificationResult,
} from '@/api/identificationResults'
import { getModelList } from '@/api/model'
import ControlPanel from './component/controlPanel.vue'
import LegendPanel from './component/legendPanel.vue'
import { createIdentificationSession } from './identificationSession'

defineOptions({
  name: 'IdentificationIndexView',
})

const map = shallowRef<Map | null>(null)
const session = createIdentificationSession({
  queryImages,
  getModelList,
  createIdentificationResult,
  getIdentificationResult,
  renderIdentificationResult,
})
const sessionView = session.view
const resultOpacity = computed({
  get: () => sessionView.value.resultOpacity,
  set: session.setResultOpacity,
})
const checkedLegends = computed({
  get: () => sessionView.value.checkedLegends,
  set: session.setCheckedLegends,
})

interface IdentificationResultErrorPayload {
  message?: string
  detail?: string | Array<{ msg?: string }>
}

function getErrorMessage(error: unknown): string {
  if (isAxiosError<IdentificationResultErrorPayload>(error)) {
    const response = error.response
    if (response !== undefined) {
      const data = response.data
      if (data !== undefined && typeof data.message === 'string') return data.message
      if (data !== undefined && typeof data.detail === 'string') return data.detail
      if (
        data !== undefined
        && Array.isArray(data.detail)
        && data.detail.length > 0
        && typeof data.detail[0].msg === 'string'
      ) return data.detail[0].msg
    }
    if (error.message) return error.message
  }
  if (error instanceof Error && error.message) return error.message
  return '地物识别失败'
}

function handleMapReady(mapInstance: Map) {
  map.value = mapInstance
  session.attachMap(mapInstance)
}

function handleMapDestroyed() {
  session.destroy()
  map.value = null
}

function handleImageSelected(imageId: number | null) {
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
  if (map.value === null) {
    ElMessage.warning('地图尚未初始化完成')
    return
  }

  session.identify().catch(error => {
    ElMessage.error(getErrorMessage(error))
  })
}

function loadCatalogs() {
  session.loadCatalogs().catch(() => undefined)
}

onMounted(loadCatalogs)

onBeforeUnmount(() => {
  session.destroy()
  map.value = null
})
</script>
<template>
  <div class="map-wrap">
    <div class="header">
      <el-button
        type="primary"
        class="export-btn"
      >
        导出结果
      </el-button>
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
      :models="sessionView.models"
      :selected-image-id="sessionView.selectedImageId"
      :selected-model-id="sessionView.selectedModelId"
      :is-identifying="sessionView.isIdentifying"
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

.export-btn {
    margin-left: auto;
}
</style>
