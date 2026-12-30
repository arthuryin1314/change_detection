<script setup lang="ts">
import { computed, onBeforeUnmount, shallowRef, watch } from 'vue'
import { Loading } from '@element-plus/icons-vue'
import type Map from 'ol/Map'
import View from 'ol/View.js'
import type { Coordinate } from 'ol/coordinate'
import { intersects } from 'ol/extent.js'
import { unByKey } from 'ol/Observable.js'
import type { EventsKey } from 'ol/events.js'
import BaseOlMap from '@/components/map/BaseOlMap.vue'
import MapTools from '@/components/map/MapTools.vue'
import {
  DEFAULT_CENTER,
  DEFAULT_ZOOM,
  fitMapToBbox,
  fitViewToBbox,
} from '@/utils/map/openlayers'
import type { ImageRecord } from '@/types/image/catalog'
import { useMapViewStore } from '@/stores/mapView'
import { getImageMap } from '@/api/image/catalog'
import { useUsersStore } from '@/stores/users'
import { createImageMapTiles, imageMapUnavailable, type ImageMapTiles } from '@/composables/image/imageMapLayer'
import { useImageCatalogSelection } from '@/composables/image/useImageCatalogSelection'
import { useImageMapPublication } from '@/composables/image/useImageMapPublication'
import { imageLayerLoadError } from '@/utils/map/imageLayerError'
import { formatImageResolution } from '@/utils/image/resolution'
import { imageMapChanged, imageMapPublishing, preserveTerminalImageMap } from '@/utils/image/mapPublication'
import { sameImageContent } from '@/utils/image/selection'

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
const users = useUsersStore()
const selectedImage = shallowRef<ImageRecord | null>(null)
const mapLayer = shallowRef<ImageMapTiles | null>(null)
const layerError = shallowRef<string | null>(null)
const layerLoading = shallowRef(false)
const showLayerLoading = shallowRef(false)
const previewView = shallowRef<{ center: Coordinate; zoom: number }>({
  center: DEFAULT_CENTER,
  zoom: DEFAULT_ZOOM,
})

const acceptSelection = useImageCatalogSelection(['preview'], () => selectedImage.value, (_, image) => {
  if (image === null) invalidateImage(imageMapUnavailable)
  else updatePreview(image)
}, (_, reason) => invalidateImage(reason))
useImageMapPublication(() => selectedImage.value, updatePreview, invalidateImage)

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
  const current = mapLayer.value
  if (current === null) return
  mapInstance.value?.removeLayer(current.layer)
  current.dispose()
  mapLayer.value = null
}

function loadPreviewLayer(image: ImageRecord): void {
  removePreviewLayer()
  const map = mapInstance.value
  if (map === null) return
  if (imageMapPublishing(image)) {
    layerLoading.value = true
    return
  }
  const current = createImageMapTiles(image, getImageMap, 0.8)
  if (current === null) {
    layerError.value = image.map_error || '这张影像暂时无法在地图上显示，影像记录仍在。请关闭预览，稍后再打开。'
    return
  }

  const { source, layer } = current
  mapLayer.value = current
  let firstScreenLoaded = false
  const updateLoading = () => {
    const extent = layer.getExtent()
    const size = map.getSize()
    layerLoading.value = !firstScreenLoaded && layerError.value === null
      && (extent === undefined || size === undefined || intersects(extent, map.getView().calculateExtent(size)))
  }
  updateLoading()
  layerEvents = [
    map.on('moveend', updateLoading),
    source.on('tileloadstart', updateLoading),
    source.on('tileloadend', () => {
      firstScreenLoaded = true
      layerLoading.value = false
    }),
    source.on('tileloaderror', () => {
      if (source.getState() === 'error') invalidateImage(imageMapUnavailable)
      else if (layerError.value === null) {
        layerLoading.value = false
        layerError.value = imageLayerLoadError('重试预览')
      }
    }),
  ]
  map.addLayer(layer)
}

function updatePreview(incoming: ImageRecord): void {
  const previous = selectedImage.value
  const image = preserveTerminalImageMap(previous, incoming)
  selectedImage.value = image
  const changedContent = previous === null || !sameImageContent(previous, image)
    || previewViewKey(previous) !== previewViewKey(image)
  if (changedContent || imageMapChanged(previous, image)) {
    loadPreviewLayer(image)
  }
  if (dialogOpened && changedContent) fitPreview(image)
}

function retryPreview(): void {
  if (layerError.value !== null && selectedImage.value !== null) loadPreviewLayer(selectedImage.value)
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
        || revision !== fitRevision || mapInstance.value !== map || !sameImageContent(selectedImage.value, image)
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
  if (selectedImage.value !== null) fitPreview(selectedImage.value)
}

function clearPreview(): void {
  fitRevision += 1
  mapInstance.value?.getView().cancelAnimations()
  removePreviewLayer()
}

function handleClose(): void {
  dialogOpened = false
  selectedImage.value = null
  clearPreview()
}

function invalidateImage(reason: string): void {
  selectedImage.value = null
  clearPreview()
  layerError.value = reason
}

function handleMapReady(map: Map): void {
  mapInstance.value = map
  if (props.modelValue && selectedImage.value !== null) loadPreviewLayer(selectedImage.value)
}

function handleMapDestroyed(): void {
  handleClose()
  mapInstance.value = null
}

watch([() => props.modelValue, () => props.image], ([visible, image]) => {
  if (!visible || image === null) {
    selectedImage.value = null
    clearPreview()
  } else {
    acceptSelection(image)
    updatePreview(image)
  }
}, { immediate: true, flush: 'sync' })
watch(() => layerLoading.value || props.loading, (waiting, _, onCleanup) => {
  if (!waiting) {
    showLayerLoading.value = false
    return
  }
  const timer = setTimeout(() => { showLayerLoading.value = true }, 300)
  onCleanup(() => clearTimeout(timer))
}, { immediate: true })
watch(() => users.sessionVersion, () => {
  handleClose()
  if (props.modelValue) emit('update:modelValue', false)
}, { flush: 'sync' })
onBeforeUnmount(handleClose)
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
        v-if="showLayerLoading"
        role="status"
        class="preview-status"
      >
        <i
          class="el-icon is-loading"
          aria-hidden="true"
        >
          <Loading />
        </i>
        图层加载中…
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
            v-if="error === null && mapLayer !== null"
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
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 6px 10px;
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.9);
  pointer-events: none;
}

.preview-status .el-icon {
  color: var(--el-color-primary);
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
