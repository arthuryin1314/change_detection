<script setup lang="ts">
import { Plus, Minus, RefreshRight } from '@element-plus/icons-vue'
import { fromLonLat } from 'ol/proj'
import type Map from 'ol/Map'
import type { Coordinate } from 'ol/coordinate'

const props = withDefaults(defineProps<{
  mapInstance?: Map | null
  initialCenter?: Coordinate
  initialZoom?: number
}>(), {
  mapInstance: null,
  initialCenter: () => fromLonLat([104, 35]),
  initialZoom: 4,
})

//地图放大功能
function zoomIn() {
  if (!props.mapInstance) return
  // 获取当前地图的视图
  const view = props.mapInstance.getView()
  // 获取当前缩放级别
  const zoom = view.getZoom()
  if (zoom == null) return
  // 设置新的缩放级别（放大一级）
  view.setZoom(zoom + 1)
}
//地图缩小功能
function zoomOut() {
  if (!props.mapInstance) return
  // 获取当前地图的视图
  const view = props.mapInstance.getView()
  // 获取当前缩放级别
  const zoom = view.getZoom()
  if (zoom == null) return
  // 设置新的缩放级别（缩小一级）
  view.setZoom(zoom - 1)
}

//复位视角
function resetView() {
  if (!props.mapInstance) return
  const view = props.mapInstance.getView()
  view.setCenter(props.initialCenter)
  view.setZoom(props.initialZoom)
}
</script>
<template>
  <div class="maptools">
    <el-button
      class="tool-button"
      :icon="Plus"
      circle
      @click="zoomIn"
    />
    <el-button
      class="tool-button"
      :icon="Minus"
      circle
      @click="zoomOut"
    />
    <el-button
      class="tool-button"
      :icon="RefreshRight"
      circle
      @click="resetView"
    />
  </div>
</template>
<style scoped>
.maptools {
    position: absolute;
    top: 10px;
    right: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 1000;
    padding: 10px;
    background: #ffffff;
    border-radius: 16px;
    box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
    backdrop-filter: blur(6px);
}

.tool-button {
    margin: 0;
    border: 1px solid #e5e7eb;
    color: #1f2937;
    transition: all 0.2s ease;
}

.tool-button:hover {
    color: #16a34a;
    border-color: #86efac;
    background-color: #f0fdf4;
    transform: translateY(-1px);
}
</style>
