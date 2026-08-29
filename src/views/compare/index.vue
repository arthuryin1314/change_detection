<script setup lang="ts">
import { ref, shallowRef, onMounted, onBeforeUnmount, onActivated, watch, nextTick } from 'vue'
import Map from 'ol/Map.js';
import TileLayer from 'ol/layer/Tile.js';
import { XYZ } from 'ol/source';
import TileWMS from 'ol/source/TileWMS.js';
import View from 'ol/View.js';
import { defaults as defaultControls } from 'ol/control';
import { transformExtent, fromLonLat } from 'ol/proj';
import { unByKey } from 'ol/Observable.js';
import type { Coordinate } from 'ol/coordinate.js'
import type { EventsKey } from 'ol/events.js'
import MapTools from '@/components/mapTools.vue'
import type { ImageRecord } from '@/types/image'
import Table from './components/table.vue'

defineOptions({
  name: 'CompareIndexView',
})

const tiandituKey = import.meta.env.VITE_TIANDITU_KEY || ''

type CompareSide = 'left' | 'right'
type CompareMode = 'twoScreen' | 'wipe'
type CompareTableRef = {
  clearCurrentRow: () => void
  setCurrentRow: (row: ImageRecord | null) => void
}
type WmsConfig = {
  serviceUrl: string
  params: Record<string, string | boolean>
}

// ===================== 状态变量 =====================

const value1 = ref(false) // 是否开启同步缩放
const INITIAL_CENTER = fromLonLat([104, 35]) // 地图初始中心点（经度104，纬度35，中国中部）
const INITIAL_ZOOM = 4 // 地图初始缩放级别

const leftMapInstance = shallowRef<Map | null>(null) // 左侧 OpenLayers 地图实例
const rightMapInstance = shallowRef<Map | null>(null) // 右侧 OpenLayers 地图实例
const leftSelectedLayer = shallowRef<TileLayer<TileWMS> | null>(null) // 左图当前加载的 WMS 图层引用
const rightSelectedLayer = shallowRef<TileLayer<TileWMS> | null>(null) // 右图当前加载的 WMS 图层引用
const leftSelectedRow = ref<ImageRecord | null>(null) // 左表格当前选中的数据行
const rightSelectedRow = ref<ImageRecord | null>(null) // 右表格当前选中的数据行
const leftTableRef = ref<CompareTableRef | null>(null) // 左 Table 组件 ref，用于控制高亮行
const rightTableRef = ref<CompareTableRef | null>(null) // 右 Table 组件 ref，用于控制高亮行

const syncListenerKeys = shallowRef<EventsKey[]>([]) // OL 视图同步事件的监听 key 集合，销毁时统一注销
const isSyncingView = ref(false) // 防止左右地图同步时互相触发死循环的标志位

// 最后一次 fitToRowBbox 后记录的视角，开启同步时用于对齐两图缩放级别
const previewView = ref<{ center: Coordinate; zoom: number }>({
  center: INITIAL_CENTER,
  zoom: INITIAL_ZOOM,
})

const radio = ref<CompareMode>('twoScreen') // 对比模式：'twoScreen'（双屏）或 'wipe'（卷帘）
const mainRef = ref<HTMLElement | null>(null) // 卷帘容器的 ref，用于计算鼠标相对位置
const wipeRatio = ref(50) // 卷帘分割比例（0~100），表示右图可见宽度占总宽度的百分比
const isDraggingWipe = ref(false) // 是否正在拖拽卷帘滑块

// ===================== 地图尺寸 =====================

// 切换对比模式或布局变化后，通知两个地图重新计算容器尺寸
function refreshMapSize() {
  leftMapInstance.value?.updateSize()
  rightMapInstance.value?.updateSize()
}

// ===================== 卷帘拖拽 =====================

// 兼容鼠标和触摸事件，统一获取横坐标
function getPointerClientX(event: MouseEvent | TouchEvent) {
  if ('touches' in event) {
    if (event.touches.length) return event.touches[0].clientX
    if (event.changedTouches.length) return event.changedTouches[0].clientX
    return undefined
  }
  return event.clientX
}

// 根据鼠标/触摸位置计算并更新 wipeRatio
// wipeRatio = (容器右边缘 - 鼠标X) / 容器宽度 * 100
// 即：鼠标越靠左，右图露出越多；越靠右，左图露出越多
function updateWipeRatio(event: MouseEvent | TouchEvent) {
  if (!mainRef.value) return

  const clientX = getPointerClientX(event)
  if (clientX == null) return

  const rect = mainRef.value.getBoundingClientRect()
  if (!rect.width) return

  const ratio = ((rect.right - clientX) / rect.width) * 100
  wipeRatio.value = Math.min(100, Math.max(0, ratio))
}

// 拖拽移动时更新卷帘比例
function onWipeDrag(event: MouseEvent | TouchEvent) {
  if (!isDraggingWipe.value) return
  updateWipeRatio(event)
}

// 拖拽结束：重置标志位并移除全局事件监听
function stopWipeDrag() {
  isDraggingWipe.value = false
  window.removeEventListener('mousemove', onWipeDrag)
  window.removeEventListener('mouseup', stopWipeDrag)
  window.removeEventListener('touchmove', onWipeDrag)
  window.removeEventListener('touchend', stopWipeDrag)
  window.removeEventListener('touchcancel', stopWipeDrag)
}

// 拖拽开始：在 window 上注册移动/结束事件，确保鼠标移出容器仍能追踪
function startWipeDrag(event: MouseEvent | TouchEvent) {
  if (radio.value !== 'wipe') return
  if (isDraggingWipe.value) return
  isDraggingWipe.value = true
  updateWipeRatio(event)
  window.addEventListener('mousemove', onWipeDrag)
  window.addEventListener('mouseup', stopWipeDrag)
  window.addEventListener('touchmove', onWipeDrag)
  window.addEventListener('touchend', stopWipeDrag)
  window.addEventListener('touchcancel', stopWipeDrag)
}

// ===================== 地图初始化 =====================

// 初始化左右两个地图实例，均以天地图作为底图，关闭默认控件（由 MapTools 组件替代）
function initMap() {
  const tiandituVecLayer = (): TileLayer<XYZ> => new TileLayer({
    source: new XYZ({
      url: `https://t0.tianditu.gov.cn/vec_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=vec&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${tiandituKey}`
    }),
  })
  const tiandituCvaLayer = (): TileLayer<XYZ> => new TileLayer({
    source: new XYZ({
      url: `https://t0.tianditu.gov.cn/cva_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=cva&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${tiandituKey}`
    }),
  })

  leftMapInstance.value = new Map({
    target: 'leftMap',
    controls: defaultControls({
      attribution: false,
      zoom: false,
      rotate: false,
    }),
    layers: [
      tiandituVecLayer(),
      tiandituCvaLayer(),
    ],
    view: new View({
      center: INITIAL_CENTER,
      zoom: INITIAL_ZOOM,
    }),
  });
  rightMapInstance.value = new Map({
    target: 'rightMap',
    controls: defaultControls({
      attribution: false,
      zoom: false,
      rotate: false,
    }),
    layers: [
      tiandituVecLayer(),
      tiandituCvaLayer(),
    ],
    view: new View({
      center: INITIAL_CENTER,
      zoom: INITIAL_ZOOM,
    }),
  });
}

onMounted(() => {
  initMap()
  initSyncListeners()
})

// keep-alive 激活时：等 DOM 恢复后通知地图刷新尺寸，确保渲染正确
// 不重新 setTarget，保留渲染器和图层状态，避免已选影像丢失
onActivated(() => {
  nextTick(() => {
    leftMapInstance.value?.updateSize()
    rightMapInstance.value?.updateSize()
  })
})

onBeforeUnmount(() => {
  // 组件真正销毁时清理全局事件监听和 OL 视图同步监听，防止内存泄漏
  stopWipeDrag()
  clearSyncListeners()
})

// ===================== 同步缩放 watch =====================

// 监听同步开关：开启时将两图缩放级别对齐到上次预览视角，再执行一次同步
watch(value1, (enabled) => {
  // 卷帘模式下强制锁定同步，不允许关闭
  if (radio.value === 'wipe' && !enabled) {
    value1.value = true
    return
  }

  if (enabled) {
    const leftView = leftMapInstance.value?.getView()
    const rightView = rightMapInstance.value?.getView()
    const previewZoom = previewView.value?.zoom

    if (leftView && previewZoom != null) {
      leftView.setZoom(previewZoom)
    }

    if (rightView && previewZoom != null) {
      rightView.setZoom(previewZoom)
    }

    syncMapView(leftMapInstance.value, rightMapInstance.value)
  }
})

// 监听对比模式切换：切换到卷帘时自动开启同步
watch(radio, (mode) => {
  if (mode === 'wipe' && !value1.value) {
    value1.value = true
  }
})

// ===================== WMS 图层加载 =====================

// 从数据行中解析出 WMS 服务地址和请求参数
// 支持完整 URL（带 query string）和仅路径两种格式
function parseWmsConfig(row: ImageRecord | null): WmsConfig | null {
  const rawUrl = row?.wms_url
  const layerName = row?.layer_name

  if (!rawUrl || !layerName) return null

  const parsedUrl = parseUrl(rawUrl)
  const serviceUrl = normalizeWmsServiceUrl(parsedUrl, rawUrl)

  let params: Record<string, string | boolean> = {
    LAYERS: layerName,
    FORMAT: 'image/png',
    TRANSPARENT: true,
  }

  if (parsedUrl) {
    // 优先取 URL query string 中的参数，没有则回退到数据行字段
    const queryLayers = parsedUrl.searchParams.get('layers') || parsedUrl.searchParams.get('LAYERS')
    const queryFormat = parsedUrl.searchParams.get('format') || parsedUrl.searchParams.get('FORMAT')
    const queryTransparent = parsedUrl.searchParams.get('transparent') || parsedUrl.searchParams.get('TRANSPARENT')

    params = {
      ...params,
      LAYERS: queryLayers || layerName,
      FORMAT: queryFormat || 'image/png',
      TRANSPARENT: queryTransparent ?? true,
    }
  }

  return {
    serviceUrl,
    params,
  }
}

// 安全解析 URL，相对路径以当前 origin 为 base
function parseUrl(rawUrl: string): URL | null {
  try {
    return new URL(rawUrl, window.location.origin)
  } catch {
    return null
  }
}

// 提取 WMS 服务的 endpoint 路径（去掉 query string）
// 优先提取 /geoserver 开头的路径段，兼容部署在子路径下的 GeoServer
function normalizeWmsServiceUrl(parsedUrl: URL | null, rawUrl: string) {
  if (!parsedUrl) return rawUrl.split('?')[0]

  const geoserverPath = extractGeoserverPath(parsedUrl.pathname)
  if (geoserverPath) return geoserverPath

  return parsedUrl.pathname
}

// 从 pathname 中截取 /geoserver 起始的路径段
function extractGeoserverPath(pathname = ''): string {
  const geoserverPrefix = '/geoserver'
  const startIndex = pathname.indexOf(geoserverPrefix)
  if (startIndex === -1) return ''
  return pathname.slice(startIndex)
}

// 将地图视角定位到数据行的 bbox 范围，动画结束后记录视角供同步使用
function fitToRowBbox(mapInstance: Map | null, row: ImageRecord | null) {
  const bbox = row?.bbox
  if (!mapInstance || !Array.isArray(bbox) || bbox.length !== 4) return

  const extent4326 = bbox.map(Number)
  if (extent4326.some(Number.isNaN)) return

  const view = mapInstance.getView()
  const projection = view.getProjection()
  // bbox 存储为 EPSG:4326，需转换为地图当前投影（通常为 EPSG:3857）
  const extent = transformExtent(extent4326, 'EPSG:4326', projection)

  view.fit(extent, {
    padding: [40, 40, 40, 40],
    duration: 500,
    maxZoom: 18,
    callback: () => {
      // 动画结束后保存当前视角，供同步另一张地图或开启同步时对齐缩放级别
      const view = mapInstance.getView()
      if (!view) return
      const center = view.getCenter()
      const zoom = view.getZoom()
      if (center && zoom) {
        previewView.value = { center, zoom }
      }
    }
  })
}

// ===================== 视图同步 =====================

// 移除所有 OL 视图事件监听，防止重复注册或内存泄漏
function clearSyncListeners() {
  if (!syncListenerKeys.value.length) return
  unByKey(syncListenerKeys.value)
  syncListenerKeys.value = []
}

// 注册左右地图的视角变化监听（center / resolution），实现联动同步
function initSyncListeners() {
  clearSyncListeners()

  const leftMap = leftMapInstance.value
  const rightMap = rightMapInstance.value
  if (!leftMap || !rightMap) return

  const leftView = leftMap.getView()
  const rightView = rightMap.getView()

  syncListenerKeys.value = [
    leftView.on('change:center', () => syncMapView(leftMap, rightMap)),
    leftView.on('change:resolution', () => syncMapView(leftMap, rightMap)),
    rightView.on('change:center', () => syncMapView(rightMap, leftMap)),
    rightView.on('change:resolution', () => syncMapView(rightMap, leftMap)),
  ]
}

// 将 sourceMap 的中心和缩放同步到 targetMap
// isSyncingView 标志位防止 A→B 触发 B→A 的反向同步，形成死循环
function syncMapView(sourceMap: Map | null, targetMap: Map | null) {
  if (!value1.value || isSyncingView.value || !sourceMap || !targetMap) return

  const sourceView = sourceMap.getView()
  const targetView = targetMap.getView()

  const sourceCenter = sourceView.getCenter()
  const sourceZoom = sourceView.getZoom()
  if (!sourceCenter || sourceZoom == null) return

  isSyncingView.value = true
  targetView.setCenter(sourceCenter)
  targetView.setZoom(sourceZoom)
  isSyncingView.value = false
}

// ===================== 图层管理 =====================

// 移除指定侧地图上当前加载的 WMS 图层
function removeSelectedLayer(side: CompareSide) {
  const isLeft = side === 'left'
  const mapRef = isLeft ? leftMapInstance : rightMapInstance
  const layerRef = isLeft ? leftSelectedLayer : rightSelectedLayer
  const mapInstance = mapRef.value

  if (!mapInstance || !layerRef.value) return
  mapInstance.removeLayer(layerRef.value)
  layerRef.value = null
}

// 将指定地图的视角重置到初始状态
function resetSingleMapView(mapInstance: Map | null) {
  if (!mapInstance) return
  const view = mapInstance.getView()
  view.setCenter(INITIAL_CENTER)
  view.setZoom(INITIAL_ZOOM)
}

// 更新指定侧当前选中的数据行记录
function updateSelectedRow(side: CompareSide, row: ImageRecord | null) {
  if (side === 'left') {
    leftSelectedRow.value = row ?? null
    return
  }
  rightSelectedRow.value = row ?? null
}

// 重置整个对比状态：移除两侧图层、清空选中行、重置视角
function resetCompare() {
  removeSelectedLayer('left')
  removeSelectedLayer('right')

  leftSelectedRow.value = null
  rightSelectedRow.value = null

  leftTableRef.value?.clearCurrentRow()
  rightTableRef.value?.clearCurrentRow()

  resetSingleMapView(leftMapInstance.value)
  resetSingleMapView(rightMapInstance.value)
}

// 将数据行应用到指定侧：同步更新选中状态、表格高亮、地图图层
// 由 swapCompare 调用，需要同时更新表格高亮，因此独立封装
function applyRowToSide(side: CompareSide, row: ImageRecord | null) {
  updateSelectedRow(side, row)

  if (side === 'left') {
    leftTableRef.value?.setCurrentRow(row ?? null)
  } else {
    rightTableRef.value?.setCurrentRow(row ?? null)
  }

  if (!row) {
    removeSelectedLayer(side)
    return
  }

  loadRowToMap(row, side)
}

// 交换左右两侧的影像
// 先暂存两侧当前值再互换，避免引用被提前覆盖导致两侧变成同一影像
function swapCompare() {
  const currentLeftRow = leftSelectedRow.value
  const currentRightRow = rightSelectedRow.value

  applyRowToSide('left', currentRightRow)
  applyRowToSide('right', currentLeftRow)
}

// 根据数据行创建 WMS 图层并加载到指定侧地图
function loadRowToMap(row: ImageRecord | null, side: CompareSide) {
  const isLeft = side === 'left'
  const mapRef = isLeft ? leftMapInstance : rightMapInstance
  const layerRef = isLeft ? leftSelectedLayer : rightSelectedLayer
  const mapInstance = mapRef.value

  if (!mapInstance || !row) return

  const config = parseWmsConfig(row)
  if (!config) {
    console.warn('无法加载图层，缺少wms_url或layer_name', row)
    return
  }

  // 先移除旧图层，再添加新图层，保证地图上只有一个 WMS 图层
  if (layerRef.value) {
    mapInstance.removeLayer(layerRef.value)
    layerRef.value = null
  }

  const wmsLayer = new TileLayer({
    source: new TileWMS({
      url: config.serviceUrl,
      params: config.params,
      serverType: 'geoserver',
      crossOrigin: 'anonymous',
    }),
  })

  mapInstance.addLayer(wmsLayer)
  layerRef.value = wmsLayer
  // 图层加载后自动将视角定位到该影像的范围
  fitToRowBbox(mapInstance, row)
}

// 表格选行事件回调：更新选中行并加载/移除对应图层
function getrow(row: ImageRecord | null, side: CompareSide) {
  updateSelectedRow(side, row)

  if (!row) {
    removeSelectedLayer(side)
    return
  }

  loadRowToMap(row, side)
}

// ===================== 对比模式切换 =====================

// 切换双屏/卷帘模式
// 卷帘模式强制开启同步；切回双屏时停止卷帘拖拽
// nextTick 后刷新地图尺寸，卷帘模式额外将右图视角对齐到左图
function selectCompareMode(value: string | number | boolean | undefined) {
  if (value === 'wipe') {
    value1.value = true
  }

  if (value === 'twoScreen') {
    stopWipeDrag()
  }

  nextTick(() => {
    refreshMapSize()
    if (value === 'wipe') {
      // 强制将右图视角同步到左图，绕过 isSyncingView 锁，确保卷帘初始对齐
      const leftView = leftMapInstance.value?.getView()
      const rightView = rightMapInstance.value?.getView()
      if (leftView && rightView) {
        const center = leftView.getCenter()
        const zoom = leftView.getZoom()
        if (center && zoom != null) {
          rightView.setCenter(center)
          rightView.setZoom(zoom)
        }
      }
    }
  })
}
</script>
<template>
  <div class="header">
    <div class="header-control">
      <div class="header-sync">
        <span class="header-label">同步缩放</span>
        <el-switch
          v-model="value1"
          inline-prompt
          :disabled="radio === 'wipe'"
        />
        <el-radio-group
          v-model="radio"
          @change="selectCompareMode"
        >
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
        对比模式：{{ leftSelectedRow?.image_name || '未选择图像' }} vs {{
          rightSelectedRow?.image_name || '未选择图像' }}
      </h1>
      <div class="header-actions">
        <el-button @click="resetCompare">
          重置对比
        </el-button>
        <el-button @click="swapCompare">
          交换左右
        </el-button>
      </div>
    </div>
  </div>
  <div
    ref="mainRef"
    class="main"
    :class="{ 'is-wipe': radio === 'wipe' }"
  >
    <div class="left">
      <MapTools
        :class="{ 'maptools-bottom-right': radio === 'wipe' }"
        :map-instance="leftMapInstance"
        :initial-center="previewView.center"
        :initial-zoom="previewView.zoom"
      />
      <div id="leftMap" />
      <div class="table-panel">
        <div class="table-panel-title">
          表格A（左图）
        </div>
        <Table
          ref="leftTableRef"
          @row-selected="(row) => getrow(row, 'left')"
        />
      </div>
    </div>
    <el-divider
      v-show="radio === 'twoScreen'"
      class="map-divider"
      direction="vertical"
    />
    <div
      class="right"
      :style="radio === 'wipe' ? { clipPath: `inset(0 0 0 ${100 - wipeRatio}%)` } : undefined"
    >
      <MapTools
        v-show="radio === 'twoScreen'"
        :map-instance="rightMapInstance"
        :initial-center="previewView.center"
        :initial-zoom="previewView.zoom"
      />
      <div id="rightMap" />
      <div
        class="table-panel"
        :class="{ 'table-panel-right': radio === 'wipe' }"
      >
        <div class="table-panel-title">
          表格B（右图）
        </div>
        <Table
          ref="rightTableRef"
          @row-selected="(row) => getrow(row, 'right')"
        />
      </div>
    </div>
    <div
      v-show="radio === 'wipe'"
      class="wipe-slider"
      :style="{ left: `${100 - wipeRatio}%` }"
      @mousedown="startWipeDrag"
      @touchstart.prevent="startWipeDrag"
    >
      <div class="wipe-slider-handle" />
    </div>
  </div>
</template>
<style scoped>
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
    height: calc(100vh - 50px);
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
}

.main.is-wipe .map-divider {
    display: none;
}

#leftMap,
#rightMap {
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
