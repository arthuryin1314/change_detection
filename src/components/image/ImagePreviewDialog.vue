<script setup lang="ts">
import { computed, shallowRef, watch } from 'vue'
import type Map from 'ol/Map'
import type { Coordinate } from 'ol/coordinate'
import TileLayer from 'ol/layer/Tile'
import TileWMS from 'ol/source/TileWMS'
import BaseOlMap from '@/components/map/BaseOlMap.vue'
import MapTools from '@/components/map/MapTools.vue'
import {
  DEFAULT_CENTER,
  DEFAULT_ZOOM,
  fitMapToBbox,
  parseWmsConfig,
} from '@/utils/map/openlayers'
import type { ImageRecord } from '@/types/image/catalog'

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
const mapInstance = shallowRef<Map | null>(null)
const wmsLayer = shallowRef<TileLayer<TileWMS> | null>(null)
const previewView = shallowRef<{ center: Coordinate; zoom: number }>({
  center: DEFAULT_CENTER,
  zoom: DEFAULT_ZOOM,
})

let dialogOpened = false
let fitRevision = 0

function removePreviewLayer(): void {
  if (mapInstance.value && wmsLayer.value) mapInstance.value.removeLayer(wmsLayer.value)
  wmsLayer.value = null
}

function loadPreviewLayer(image: ImageRecord): void {
  removePreviewLayer()
  const map = mapInstance.value
  const config = parseWmsConfig(image)
  if (!map || !config) {
    console.warn('无法加载图层，缺少 wms_url 或 layer_name', image)
    return
  }

  wmsLayer.value = new TileLayer({
    source: new TileWMS({
      url: config.serviceUrl,
      params: { ...config.params, TILED: true },
      serverType: 'geoserver',
      crossOrigin: 'anonymous',
    }),
    opacity: 0.8,
  })
  map.addLayer(wmsLayer.value)
  if (dialogOpened) fitPreview(image)
}

function fitPreview(image: ImageRecord): void {
  const map = mapInstance.value
  if (map === null) return
  const revision = ++fitRevision
  map.getView().cancelAnimations()
  map.updateSize()
  fitMapToBbox(map, image.bbox, {
    padding: [50, 50, 50, 50],
    duration: 1000,
    maxZoom: 16,
    callback: isFinished => {
      if (
        !isFinished || !dialogOpened || !props.modelValue
        || revision !== fitRevision || mapInstance.value !== map || props.image !== image
      ) return
      const center = map.getView().getCenter()
      const zoom = map.getView().getZoom()
      if (center && zoom != null) previewView.value = { center: [...center], zoom }
    },
  })
}

function handleOpened(): void {
  if (!props.modelValue) return
  dialogOpened = true
  if (props.image !== null) fitPreview(props.image)
}

function handleClose(): void {
  dialogOpened = false
  fitRevision += 1
  const map = mapInstance.value
  if (map !== null) map.getView().cancelAnimations()
  removePreviewLayer()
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
    fitRevision += 1
    mapInstance.value?.getView().cancelAnimations()
    removePreviewLayer()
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
        :initial-center="DEFAULT_CENTER"
        :initial-zoom="DEFAULT_ZOOM"
        @ready="handleMapReady"
        @destroyed="handleMapDestroyed"
      />
      <div
        v-if="error !== null"
        class="preview-error"
      >
        <el-alert
          :title="error"
          type="error"
          :closable="false"
          show-icon
        />
      </div>
    </div>
  </el-dialog>
</template>

<style scoped>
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
