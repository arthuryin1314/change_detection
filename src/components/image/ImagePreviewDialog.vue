<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import type Map from 'ol/Map'
import View from 'ol/View.js'
import type { Coordinate } from 'ol/coordinate'
import TileLayer from 'ol/layer/Tile'
import TileWMS from 'ol/source/TileWMS'
import { unByKey } from 'ol/Observable.js'
import type { EventsKey } from 'ol/events.js'
import BaseOlMap from '@/components/map/BaseOlMap.vue'
import MapTools from '@/components/map/MapTools.vue'
import {
  DEFAULT_CENTER,
  DEFAULT_ZOOM,
  fitMapToBbox,
  fitViewToBbox,
  parseWmsConfig,
} from '@/utils/map/openlayers'
import type { ImageRecord } from '@/types/image/catalog'
import { useMapViewStore } from '@/stores/mapView'
import { imageLayerLoadError } from '@/utils/map/imageLayerError'
import { formatImageResolution } from '@/utils/image/resolution'

const props = withDefaults(defineProps<{
  modelValue: boolean
  image: ImageRecord | null
  title?: string
  loading?: boolean
  error?: string | null
}>(), {
  title: '遥感影像预览',
  loading: false,
  error: null,
})

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
}>()

const visible = computed({
  get: () => props.modelValue,
  set: value => emit('update:modelValue', value)
})
const imageViewKey = computed(() => props.image === null ? null : previewViewKey(props.image))
const mapInstance = shallowRef<Map | null>(null)
const mapViews = useMapViewStore()
const wmsLayer = shallowRef<TileLayer<TileWMS> | null>(null)
const layerError = shallowRef<string | null>(null)
const layerLoading = shallowRef(false)
const previewView = shallowRef<{ center: Coordinate; zoom: number }>({
  center: DEFAULT_CENTER,
  zoom: DEFAULT_ZOOM,
})

let dialogOpened = false
let fitRevision = 0
let layerEvents: EventsKey[] = []

function previewViewKey(image: ImageRecord): string {
  return `${image.id}:${image.bbox?.join(',') ?? ''}`
}

function removePreviewLayer(): void {
  unByKey(layerEvents)
  layerEvents = []
  layerError.value = null
  layerLoading.value = false
  if (mapInstance.value && wmsLayer.value) mapInstance.value.removeLayer(wmsLayer.value)
  wmsLayer.value = null
}

function loadPreviewLayer(image: ImageRecord): void {
  removePreviewLayer()
  const map = mapInstance.value
  if (map === null) return
  const config = parseWmsConfig(image)
  if (config === null) {
    layerError.value = '这张影像暂时无法在地图上显示，影像记录仍在。请关闭预览，稍后再打开。'
    return
  }

  const source = new TileWMS({
    url: config.serviceUrl,
    params: { ...config.params, TILED: true },
    serverType: 'geoserver',
    crossOrigin: 'anonymous',
  })
  const layer = new TileLayer({ source, opacity: 0.8 })
  wmsLayer.value = layer
  layerLoading.value = true
  const isCurrent = () => wmsLayer.value === layer && props.modelValue && props.image === image
  layerEvents = [
    source.once('tileloadend', () => { if (isCurrent()) layerLoading.value = false }),
    source.on('tileloaderror', () => {
      if (!isCurrent() || layerError.value !== null) return
      layerLoading.value = false
      layerError.value = imageLayerLoadError('重试预览')
    }),
  ]
  map.addLayer(layer)
  if (dialogOpened) fitPreview(image)
}

function retryPreview(): void {
  if (layerError.value !== null && props.image !== null) loadPreviewLayer(props.image)
}

function fitPreview(image: ImageRecord): void {
  const map = mapInstance.value
  if (map === null) return
  const revision = ++fitRevision
  const view = map.getView()
  view.cancelAnimations()
  map.updateSize()
  const fitOptions = { padding: [50, 50, 50, 50], maxZoom: 16 }
  const saved = mapViews.getView('databasePreview', previewViewKey(image))
  if (saved !== null) {
    view.setCenter([...saved.center])
    view.setZoom(saved.zoom)

    // Calculate the reset target without fitting the visible map over the saved view.
    const resetView = new View({ projection: view.getProjection() })
    fitViewToBbox(resetView, image.bbox, {
      ...fitOptions,
      size: map.getSize(),
      duration: undefined,
    })
    const center = resetView.getCenter()
    const zoom = resetView.getZoom()
    if (center && zoom != null) previewView.value = { center, zoom }
    return
  }
  fitMapToBbox(map, image.bbox, {
    ...fitOptions,
    duration: 1000,
    callback: isFinished => {
      if (
        !isFinished || !dialogOpened || !props.modelValue
        || revision !== fitRevision || mapInstance.value !== map || props.image !== image
      ) return
      const center = view.getCenter()
      const zoom = view.getZoom()
      if (center && zoom != null) previewView.value = { center: [...center], zoom }
    },
  })
}

function handleOpened(): void {
  if (!props.modelValue) return
  dialogOpened = true
  if (props.image !== null) fitPreview(props.image)
}

function clearPreview(): void {
  fitRevision += 1
  mapInstance.value?.getView().cancelAnimations()
  removePreviewLayer()
}

function handleClose(): void {
  dialogOpened = false
  clearPreview()
}

function handleMapReady(map: Map): void {
  mapInstance.value = map
  if (props.modelValue && props.image) loadPreviewLayer(props.image)
}

function handleMapDestroyed(): void {
  handleClose()
  mapInstance.value = null
}

watch([() => props.modelValue, () => props.image], ([visible, image]) => {
  if (!visible || image === null) {
    clearPreview()
  } else if (mapInstance.value) {
    loadPreviewLayer(image)
  }
})
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="title"
    width="800"
    destroy-on-close
    @opened="handleOpened"
    @close="handleClose"
  >
    <p
      v-if="image !== null"
      class="preview-identity"
    >
      {{ image.image_name }} · 分辨率 {{ formatImageResolution(image) }}
    </p>
    <p class="preview-help">
      拖动地图查看位置，用右侧按钮缩放或恢复全图。关闭预览可返回原页面。
    </p>
    <div
      v-loading="loading"
      class="preview-map-wrap"
    >
      <MapTools
        :map-instance="mapInstance"
        :initial-center="previewView.center"
        :initial-zoom="previewView.zoom"
      />
      <BaseOlMap
        scene="databasePreview"
        :view-key="imageViewKey"
        :initial-center="DEFAULT_CENTER"
        :initial-zoom="DEFAULT_ZOOM"
        @ready="handleMapReady"
        @destroyed="handleMapDestroyed"
      />
      <p
        v-if="layerLoading || loading"
        role="status"
        class="preview-status"
      >
        正在加载影像…
      </p>
      <div
        v-if="error !== null || layerError !== null"
        class="preview-error"
      >
        <el-alert
          :title="error ?? layerError ?? ''"
          type="error"
          :closable="false"
          show-icon
        >
          <el-button
            v-if="error === null && wmsLayer !== null"
            link
            @click="retryPreview"
          >
            重试预览
          </el-button>
        </el-alert>
      </div>
    </div>
    <template #footer>
      <el-button @click="visible = false">
        关闭预览
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.preview-identity {
  margin: 0;
  font-weight: 600;
}

.preview-help {
  margin: 6px 0 12px;
  color: var(--el-text-color-secondary);
}

.preview-status {
  position: absolute;
  top: 12px;
  left: 12px;
  margin: 0;
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--el-bg-color);
}

.preview-map-wrap {
  position: relative;
  width: 100%;
  height: 400px;
}

.preview-error {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: grid;
  padding: 24px;
  place-items: center;
  background: rgba(248, 250, 252, 0.92);
}
</style>
