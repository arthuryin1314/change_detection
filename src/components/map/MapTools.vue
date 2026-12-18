<script setup lang="ts">
import { Minus, Plus, RefreshRight } from '@element-plus/icons-vue'
import type Map from 'ol/Map.js'
import type { Coordinate } from 'ol/coordinate.js'
import { DEFAULT_CENTER, DEFAULT_ZOOM } from '@/utils/map/openlayers'

const props = withDefaults(defineProps<{
  mapInstance?: Map | null
  initialCenter?: Coordinate
  initialZoom?: number
}>(), {
  mapInstance: null,
  initialCenter: () => [...DEFAULT_CENTER],
  initialZoom: DEFAULT_ZOOM,
})

function zoomBy(delta: number) {
  const view = props.mapInstance?.getView()
  const zoom = view?.getZoom()
  if (view && zoom != null) view.setZoom(zoom + delta)
}

function resetView() {
  const view = props.mapInstance?.getView()
  if (!view) return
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
      @click="zoomBy(1)"
    />
    <el-button
      class="tool-button"
      :icon="Minus"
      circle
      @click="zoomBy(-1)"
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
  z-index: 1000;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  background: #ffffff;
  border-radius: 16px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
  backdrop-filter: blur(6px);
}

.tool-button {
  margin: 0;
  color: #1f2937;
  border: 1px solid #e5e7eb;
  transition: all 0.2s ease;
}

.tool-button:hover {
  color: #16a34a;
  background-color: #f0fdf4;
  border-color: #86efac;
  transform: translateY(-1px);
}
</style>
