<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onDeactivated,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import { ElMessage } from 'element-plus'
import type Map from 'ol/Map.js'
import BaseOlMap from '@/components/map/BaseOlMap.vue'
import MapTools from '@/components/map/MapTools.vue'
import {
  DEFAULT_CENTER,
  DEFAULT_ZOOM,
} from '@/utils/map/openlayers'
import type { ImageRecord } from '@/types/image/catalog'
import { createCompareSession, type CompareMode, type CompareSide } from './compareSession'
import ImageSelectionTable from '@/components/image/ImageSelectionTable.vue'
import { useImageCatalogSelection } from '@/composables/image/useImageCatalogSelection'
import { useImageCatalogStore } from '@/stores/imageCatalog'
import { useUsersStore } from '@/stores/users'
import { getImageDetails, getImageMap } from '@/api/image/catalog'
import { getRequestError } from '@/utils/http/apiError'
import { imageMapPublishing } from '@/utils/image/mapPublication'
import { imageSelectionInvalidation } from '@/utils/image/selection'

defineOptions({
  name: 'CompareIndexView',
})

const session = createCompareSession(getImageMap)
const sessionView = session.view
const users = useUsersStore()
const catalog = useImageCatalogStore()
const selectionChecks: Partial<Record<CompareSide, AbortController>> = {}
const mainRef = useTemplateRef<HTMLElement>('main')
const isDraggingWipe = shallowRef(false)
let activePointerId: number | null = null
let activeSlider: HTMLElement | null = null

const mode = computed<CompareMode>({
  get: () => sessionView.value.mode,
  set: (nextMode) => {
    void applyMode(nextMode)
  },
})
const modeLabel = computed(() =>
  mode.value === 'twoScreen' ? '双屏比对' : '卷帘比对',
)
const modeHelp = computed(() => mode.value === 'twoScreen'
  ? '并排查看两张影像，开启同步缩放可一起移动和缩放。'
  : '拖动地图上的分隔线对照两张影像，点击表格可随时换图。')
const syncEnabled = computed({
  get: () => sessionView.value.syncEnabled,
  set: (enabled: boolean) => {
    session.setSyncEnabled(enabled)
  },
})

async function applyMode(nextMode: CompareMode): Promise<void> {
  if (nextMode === 'twoScreen') stopWipeDrag()
  try {
    await session.setMode(nextMode)
  } catch {
    const label = nextMode === 'twoScreen' ? '双屏比对' : '卷帘比对'
    ElMessage.error(`暂时无法切换到${label}，请稍后再试。`)
  }
}

function handleMapReady(side: CompareSide, map: Map): void {
  session.attachMap(side, map)
}

function handleMapDestroyed(side: CompareSide): void {
  const map = side === 'left' ? sessionView.value.left.map : sessionView.value.right.map
  if (map === null) return
  session.detachMap(side)
}

function selectedImageId(side: CompareSide): number | null {
  return sessionView.value[side].selectedImage?.id ?? null
}

function handleImageSelected(side: CompareSide, image: ImageRecord | null): void {
  try {
    session.selectImage(side, image)
  } catch (error) {
    if (error instanceof Error && error.name === 'CompareSessionError') {
      ElMessage.error('这张影像还不能在地图上显示，原选择仍保留，请选择另一张影像。')
    } else {
      ElMessage.error('暂时无法切换影像，请稍后再试。')
    }
  }
}

const acceptSelection = useImageCatalogSelection(
  ['left', 'right'],
  side => sessionView.value[side].selectedImage,
  handleImageSelected,
  (side, reason) => {
    session.selectImage(side, null)
    ElMessage.warning(reason)
  },
)

async function selectImage(side: CompareSide, image: ImageRecord): Promise<void> {
  selectionChecks[side]?.abort()
  const { selectedImage, layerLoading } = sessionView.value[side]
  if (layerLoading && selectedImage === image) return
  if (!imageMapPublishing(image)) {
    handleImageSelected(side, image)
    acceptSelection(image)
    return
  }

  const controller = new AbortController()
  const { signal } = controller
  const revision = catalog.revision
  selectionChecks[side] = controller
  try {
    const latest = await getImageDetails(image.id, undefined, { signal, silentError: true })
    if (signal.aborted) return
    const notice = catalog.changes.get(image.id)
    const reason = notice?.kind === 'deleted' ? `“${image.image_name}”已删除，请重新选择影像。`
      : imageSelectionInvalidation(image, latest, (notice?.replacementRevision ?? 0) > revision)
    if (reason !== null) ElMessage.warning(reason)
    else if (imageMapPublishing(latest)) ElMessage.warning('这张影像的地图正在发布，请稍后再选。')
    else if (!latest.layer_name) ElMessage.warning(latest.map_error || '这张影像暂时没有可用于比对的地图图层。')
    else {
      handleImageSelected(side, latest)
      acceptSelection(latest)
    }
  } catch (cause) {
    if (!signal.aborted) ElMessage.warning(getRequestError(cause, '暂时无法核对这张影像的地图状态，请稍后再试。').message)
  } finally {
    if (selectionChecks[side] === controller) delete selectionChecks[side]
  }
}

function cancelSelectionChecks(): void {
  selectionChecks.left?.abort()
  selectionChecks.right?.abort()
}

function swapImages(): void {
  cancelSelectionChecks()
  session.swap()
}

function resetImages(): void {
  cancelSelectionChecks()
  session.reset()
}

function updateWipeRatio(event: PointerEvent): void {
  const main = mainRef.value
  if (main === null) return

  const rect = main.getBoundingClientRect()
  if (rect.width <= 0) return

  const ratio = ((rect.right - event.clientX) / rect.width) * 100
  session.setWipeRatio(ratio)
}

function startWipeDrag(event: PointerEvent): void {
  if (mode.value !== 'wipe' || isDraggingWipe.value) return

  const slider = event.currentTarget as HTMLElement
  slider.setPointerCapture(event.pointerId)
  activePointerId = event.pointerId
  activeSlider = slider
  isDraggingWipe.value = true
  updateWipeRatio(event)
}

function onWipeDrag(event: PointerEvent): void {
  if (!isDraggingWipe.value || event.pointerId !== activePointerId) return
  updateWipeRatio(event)
}

function stopWipeDrag(event?: PointerEvent): void {
  if (event !== undefined && event.pointerId !== activePointerId) return
  const slider = activeSlider
  const pointerId = activePointerId
  activePointerId = null
  activeSlider = null
  isDraggingWipe.value = false
  if (slider !== null && pointerId !== null) {
    if (slider.hasPointerCapture(pointerId)) {
      slider.releasePointerCapture(pointerId)
    }
  }
}

onDeactivated(() => {
  cancelSelectionChecks()
  stopWipeDrag()
})
watch(() => users.sessionVersion, () => {
  stopWipeDrag()
  resetImages()
}, { flush: 'sync' })

onBeforeUnmount(() => {
  cancelSelectionChecks()
  stopWipeDrag()
  session.destroy()
})
</script>
<template>
  <div class="header">
    <div class="header-control">
      <div class="header-sync">
        <span class="header-label">同步缩放</span>
        <el-switch
          v-model="syncEnabled"
          inline-prompt
          aria-label="同步缩放"
          :disabled="mode === 'wipe'"
        />
        <el-radio-group v-model="mode">
          <el-radio
            value="twoScreen"
            size="large"
          >
            双屏比对
          </el-radio>
          <el-radio
            value="wipe"
            size="large"
          >
            卷帘比对
          </el-radio>
        </el-radio-group>
      </div>
      <h1 class="header-title">
        {{ modeLabel }}
      </h1>
      <div class="header-actions">
        <el-button @click="resetImages">
          重置对比
        </el-button>
        <el-button @click="swapImages">
          交换左右
        </el-button>
      </div>
    </div>
  </div>
  <div class="compare-help">
    <p>左右各选一张影像。{{ modeHelp }} 重置会清空两侧选择。</p>
    <RouterLink to="/database">
      返回影像仓库
    </RouterLink>
  </div>
  <div
    v-for="side in (['left', 'right'] as const)"
    :key="side"
  >
    <div
      v-if="sessionView[side].layerError !== null"
      class="compare-error"
      role="alert"
    >
      {{ side === 'left' ? '左图' : '右图' }}：{{ sessionView[side].layerError }}
      <el-button
        v-if="sessionView[side].canRetryLayer"
        link
        @click="session.retryLayer(side)"
      >
        重试影像
      </el-button>
    </div>
  </div>
  <div
    ref="main"
    class="main"
    :class="{ 'is-wipe': mode === 'wipe' }"
  >
    <div class="left">
      <MapTools
        :class="{ 'maptools-bottom-right': mode === 'wipe' }"
        :map-instance="sessionView.left.map"
        :initial-center="sessionView.left.resetCenter"
        :initial-zoom="sessionView.left.resetZoom"
      />
      <BaseOlMap
        class="compare-map"
        scene="compareLeft"
        :initial-center="DEFAULT_CENTER"
        :initial-zoom="DEFAULT_ZOOM"
        @ready="handleMapReady('left', $event)"
        @destroyed="handleMapDestroyed('left')"
      />
      <div class="table-panel">
        <div class="table-panel-title">
          左侧影像
        </div>
        <p class="selection-help">
          {{ sessionView.left.selectedImage?.image_name ?? '点击一行选择影像' }} · 分辨率单位为米/像素
        </p>
        <p
          v-if="sessionView.left.layerLoading"
          class="selection-help"
          role="status"
        >
          正在加载左图…
        </p>
        <ImageSelectionTable
          :selected-image-id="selectedImageId('left')"
          @select="(image) => selectImage('left', image)"
        />
      </div>
    </div>
    <el-divider
      v-show="mode === 'twoScreen'"
      class="map-divider"
      direction="vertical"
    />
    <div class="right">
      <MapTools
        v-show="mode === 'twoScreen'"
        :map-instance="sessionView.right.map"
        :initial-center="sessionView.right.resetCenter"
        :initial-zoom="sessionView.right.resetZoom"
      />
      <BaseOlMap
        class="compare-map"
        :style="mode === 'wipe' ? { clipPath: `inset(0 0 0 ${100 - sessionView.wipeRatio}%)` } : undefined"
        scene="compareRight"
        :initial-center="DEFAULT_CENTER"
        :initial-zoom="DEFAULT_ZOOM"
        @ready="handleMapReady('right', $event)"
        @destroyed="handleMapDestroyed('right')"
      />
      <div
        class="table-panel"
        :class="{ 'table-panel-right': mode === 'wipe' }"
      >
        <div class="table-panel-title">
          右侧影像
        </div>
        <p class="selection-help">
          {{ sessionView.right.selectedImage?.image_name ?? '点击一行选择影像' }} · 分辨率单位为米/像素
        </p>
        <p
          v-if="sessionView.right.layerLoading"
          class="selection-help"
          role="status"
        >
          正在加载右图…
        </p>
        <ImageSelectionTable
          :selected-image-id="selectedImageId('right')"
          @select="(image) => selectImage('right', image)"
        />
      </div>
    </div>
    <div
      v-show="mode === 'wipe'"
      class="wipe-slider"
      :style="{ left: `${100 - sessionView.wipeRatio}%` }"
      @pointerdown.prevent="startWipeDrag"
      @pointermove="onWipeDrag"
      @pointerup="stopWipeDrag"
      @pointercancel="stopWipeDrag"
      @lostpointercapture="stopWipeDrag"
    >
      <div class="wipe-slider-handle" />
    </div>
  </div>
</template>
<style scoped>
.compare-error {
  padding: 4px 16px;
  color: var(--el-color-danger);
}

.compare-help {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 16px;
  padding: 8px 16px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}

.compare-help p {
  margin: 0;
}

.compare-help a {
  color: var(--el-color-primary);
}

.selection-help {
  margin: 0 0 8px;
  color: var(--el-text-color-secondary);
  font-size: 13px;
}

.header {
  display: flex;
  align-items: center;
  padding: 0 16px;
  height: 50px;
  background-color: #1d283a;
}

.header-control {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  position: relative;
  width: 100%;
  gap: 16px;
}

.header-sync {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}

.header-label {
  color: #ffffff;
  font-size: 16px;
  line-height: 1;
}

:deep(.header-sync .el-radio__label) {
  color: #ffffff;
}

.header-title {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  margin: 0;
  color: #ffffff;
  font-size: 18px;
  font-weight: 600;
  line-height: 1;
  white-space: nowrap;
}

.header-actions {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.main {
  display: flex;
  height: calc(100vh - 158px);
  min-height: 400px;
  gap: 0;
  position: relative;
}

.left,
.right {
  flex: 1;
  height: 100%;
  position: relative;
}

.main.is-wipe {
  display: block;
  overflow: hidden;
}

.main.is-wipe .left,
.main.is-wipe .right {
  position: absolute;
  top: 0;
  bottom: 0;
  height: 100%;
}

.main.is-wipe .left {
  left: 0;
  right: 0;
  width: 100%;
}

.main.is-wipe .right {
  left: 0;
  right: 0;
  width: 100%;
  overflow: visible;
  z-index: 2;
  pointer-events: none;
}

.main.is-wipe .right .compare-map,
.main.is-wipe .right .table-panel {
  pointer-events: auto;
}

.main.is-wipe .map-divider {
  display: none;
}

.compare-map {
  width: 100%;
  height: 100%;
}

.table-panel {
  position: absolute;
  top: 12px;
  left: 12px;
  z-index: 1000;
  width: 420px;
  max-width: calc(100% - 88px);
  max-height: calc(100% - 24px);
  overflow: auto;
  padding: 12px;
  background: rgba(255, 255, 255, 0.96);
  border-radius: 12px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.16);
}

.table-panel-right {
  left: auto;
  right: 12px;
}

.is-wipe .table-panel {
  box-sizing: border-box;
  max-width: calc(50% - 24px);
}

.table-panel-title {
  margin-bottom: 10px;
  font-size: 24px;
  font-weight: 600;
  line-height: 1;
  color: #1f2937;
  text-align: center;
}

:deep(.map-divider.el-divider--vertical) {
  height: 100%;
  margin: 0;
}

.wipe-slider {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 0;
  z-index: 1100;
  cursor: col-resize;
  touch-action: none;
}

.wipe-slider::before {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: -1px;
  width: 2px;
  background: #ffffff;
}

.wipe-slider-handle {
  position: absolute;
  top: 50%;
  left: 0;
  transform: translate(-50%, -50%);
  width: 20px;
  height: 44px;
  border-radius: 999px;
  background: #ffffff;
  border: 1px solid #d1d5db;
  box-shadow: 0 4px 10px rgba(0, 0, 0, 0.15);
}

:deep(.maptools-bottom-right.maptools) {
  top: auto;
  right: 16px;
  bottom: 16px;
}
</style>
