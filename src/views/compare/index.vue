<script setup>
import { ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue'
import Map from 'ol/Map.js';
import OSM from 'ol/source/OSM.js';
import TileLayer from 'ol/layer/Tile.js';
import TileWMS from 'ol/source/TileWMS.js';
import View from 'ol/View.js';
import { defaults as defaultControls } from 'ol/control';
import { transformExtent, fromLonLat } from 'ol/proj';
import { unByKey } from 'ol/Observable.js';
import MapTools from '@/components/mapTools.vue'
import Table from './components/table.vue'
defineOptions({
    name: 'CompareIndexView',
})

// ===================== 状态变量 =====================

// 是否开启同步缩放
const value1 = ref(false)
// 地图初始中心点（经度104，纬度35，即中国中部）
const INITIAL_CENTER = fromLonLat([104, 35])
const INITIAL_ZOOM = 4

// 左右两个 OpenLayers 地图实例
const leftMapInstance = ref(null)
const rightMapInstance = ref(null)
// 当前加载到左右地图上的 WMS 图层引用（用于切换时先移除旧图层）
const leftSelectedLayer = ref(null)
const rightSelectedLayer = ref(null)
// 左右表格当前选中的数据行
const leftSelectedRow = ref(null)
const rightSelectedRow = ref(null)
// 左右 Table 组件的 ref，用于控制高亮行
const leftTableRef = ref(null)
const rightTableRef = ref(null)
// 存储 OpenLayers 视图同步事件的监听 key，用于销毁时注销
const syncListenerKeys = ref([])
// 防止同步时互相触发死循环的标志位
const isSyncingView = ref(false)
// 记录最后一次 fitToRowBbox 后的视角，用于开启同步时对齐缩放级别
const previewView = ref({
    center: INITIAL_CENTER,
    zoom: INITIAL_ZOOM,
})
// 当前对比模式：'twoScreen'（双屏）或 'wipe'（卷帘）
const radio = ref('twoScreen')
// 卷帘模式下整体容器的 ref，用于计算鼠标相对位置
const mainRef = ref(null)
// 卷帘分割比例（0~100），表示右图可见宽度占总宽度的百分比
const wipeRatio = ref(50)
// 是否正在拖拽卷帘滑块
const isDraggingWipe = ref(false)

// ===================== 地图尺寸 =====================

// 切换对比模式或布局变化后，通知两个地图重新计算容器尺寸
function refreshMapSize() {
    leftMapInstance.value?.updateSize()
    rightMapInstance.value?.updateSize()
}

// ===================== 卷帘拖拽 =====================

// 兼容鼠标和触摸事件，统一获取横坐标
function getPointerClientX(event) {
    if (event.touches?.length) return event.touches[0].clientX
    if (event.changedTouches?.length) return event.changedTouches[0].clientX
    return event.clientX
}

// 根据鼠标/触摸位置计算并更新 wipeRatio
// wipeRatio = (容器右边缘 - 鼠标X) / 容器宽度 * 100
// 即：鼠标越靠左，右图露出越多；越靠右，左图露出越多
function updateWipeRatio(event) {
    if (!mainRef.value) return

    const clientX = getPointerClientX(event)
    if (clientX == null) return

    const rect = mainRef.value.getBoundingClientRect()
    if (!rect.width) return

    const ratio = ((rect.right - clientX) / rect.width) * 100
    wipeRatio.value = Math.min(100, Math.max(0, ratio))
}

// 拖拽移动时更新卷帘比例
function onWipeDrag(event) {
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
function startWipeDrag(event) {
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

function initMap() {
    leftMapInstance.value = new Map({
        target: 'leftMap',
        controls: defaultControls({
            attribution: false, // 关闭版权控件
            zoom: false,      // 如果你也想自定义缩放按钮，这里也关掉
            rotate: false     // 关闭旋转控件
        }),
        layers: [
            new TileLayer({
                source: new OSM(),
            }),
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
            rotate: false
        }),
        layers: [
            new TileLayer({
                source: new OSM(),
            }),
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

onBeforeUnmount(() => {
    // 组件销毁前清理拖拽监听和地图视图同步监听，防止内存泄漏
    stopWipeDrag()
    clearSyncListeners()
})

// ===================== 同步缩放 watch =====================

// 监听同步开关：开启时将两图缩放级别对齐到 previewView，再执行一次同步
watch(value1, (enabled) => {
    // 卷帘模式下不允许关闭同步（强制锁定）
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
function parseWmsConfig(row) {
    const rawUrl = row?.wms_url
    const layerName = row?.layer_name

    if (!rawUrl || !layerName) return null

    const parsedUrl = parseUrl(rawUrl)
    const serviceUrl = normalizeWmsServiceUrl(parsedUrl, rawUrl)

    let params = {
        LAYERS: layerName,
        FORMAT: 'image/png',
        TRANSPARENT: true,
    }

    if (parsedUrl) {
        // 优先取 URL query string 中的参数，没有则使用数据行字段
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
function parseUrl(rawUrl) {
    try {
        return new URL(rawUrl, window.location.origin)
    } catch {
        return null
    }
}

// 提取 WMS 服务的 endpoint 路径，去掉 query string
// 优先提取 /geoserver 开头的路径段（兼容部署在子路径下的 GeoServer）
function normalizeWmsServiceUrl(parsedUrl, rawUrl) {
    if (!parsedUrl) return rawUrl.split('?')[0]

    const geoserverPath = extractGeoserverPath(parsedUrl.pathname)
    if (geoserverPath) return geoserverPath

    return parsedUrl.pathname
}

function extractGeoserverPath(pathname = '') {
    const geoserverPrefix = '/geoserver'
    const startIndex = pathname.indexOf(geoserverPrefix)
    if (startIndex === -1) return ''
    return pathname.slice(startIndex)
}

// 将地图视角定位到数据行的 bbox 范围，动画过渡后记录视角供同步使用
function fitToRowBbox(mapInstance, row) {
    const bbox = row?.bbox
    if (!mapInstance || !Array.isArray(bbox) || bbox.length !== 4) return

    const extent4326 = bbox.map(Number)
    if (extent4326.some(Number.isNaN)) return

    const view = mapInstance.getView()
    const projection = view.getProjection()
    // bbox 存储为 EPSG:4326，需转换为地图当前投影
    const extent = transformExtent(extent4326, 'EPSG:4326', projection)

    view.fit(extent, {
        padding: [40, 40, 40, 40],
        duration: 500,
        maxZoom: 18,
        callback: () => {
            // 动画结束后保存当前视角，用于同步另一张地图或开启同步时对齐
            const view = mapInstance.getView()
            if (!view) return
            const center = view.getCenter()
            const zoom = view.getZoom()
            if (center && zoom) {
                previewView.value = {
                    center,
                    zoom,
                }
            }
        }
    })
}

// ===================== 视图同步 =====================

// 移除 OpenLayers 视图事件监听，防止重复注册或内存泄漏
function clearSyncListeners() {
    if (!syncListenerKeys.value.length) return
    unByKey(syncListenerKeys.value)
    syncListenerKeys.value = []
}

// 注册左右地图的视角变化监听，实现联动同步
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
// isSyncingView 标志位防止 A→B 同步触发 B→A 的反向同步，形成死循环
function syncMapView(sourceMap, targetMap) {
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
function removeSelectedLayer(side) {
    const isLeft = side === 'left'
    const mapRef = isLeft ? leftMapInstance : rightMapInstance
    const layerRef = isLeft ? leftSelectedLayer : rightSelectedLayer
    const mapInstance = mapRef.value

    if (!mapInstance || !layerRef.value) return
    mapInstance.removeLayer(layerRef.value)
    layerRef.value = null
}

// 将指定地图的视角重置到初始状态
function resetSingleMapView(mapInstance) {
    if (!mapInstance) return
    const view = mapInstance.getView()
    view.setCenter(INITIAL_CENTER)
    view.setZoom(INITIAL_ZOOM)
}

// 更新指定侧当前选中的数据行记录
function updateSelectedRow(side, row) {
    if (side === 'left') {
        leftSelectedRow.value = row ?? null
        return
    }
    rightSelectedRow.value = row ?? null
}

// 重置整个对比状态：移除图层、清空选中行、重置视角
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

// 将数据行应用到指定侧：更新选中状态、同步表格高亮、加载图层
// 供 swapCompare 内部调用（同时需要更新表格高亮）
function applyRowToSide(side, row) {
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

// 交换左右两侧的影像：暂存当前值后互换，避免引用被提前覆盖
function swapCompare() {
    const currentLeftRow = leftSelectedRow.value
    const currentRightRow = rightSelectedRow.value

    applyRowToSide('left', currentRightRow)
    applyRowToSide('right', currentLeftRow)
}

// 根据数据行创建 WMS 图层并加载到指定侧地图
function loadRowToMap(row, side) {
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
    // 加载图层后自动定位到该影像的范围
    fitToRowBbox(mapInstance, row)
}

// 表格选行事件回调：更新选中行并加载/移除对应图层
function getrow(row, side) {
    updateSelectedRow(side, row)

    if (!row) {
        removeSelectedLayer(side)
        return
    }

    loadRowToMap(row, side)
}

// ===================== 对比模式切换 =====================

function selectCompareMode(value) {
    if (value === 'wipe') {
        // 卷帘模式强制开启同步
        value1.value = true
    }

    if (value === 'twoScreen') {
        stopWipeDrag()
    }

    nextTick(() => {
        // 切换模式后容器尺寸变化，需通知地图重新计算
        refreshMapSize()
        if (value === 'wipe') {
            // 强制将右图视角同步到左图，无论 isSyncingView 状态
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
                <el-switch v-model="value1" inline-prompt :disabled="radio === 'wipe'" />
                <el-radio-group v-model="radio" @change="selectCompareMode">
                    <el-radio value="twoScreen" size="large">双屏比对</el-radio>
                    <el-radio value="wipe" size="large">卷帘比对</el-radio>
                </el-radio-group>
            </div>
            <h1 class="header-title">对比模式：{{ leftSelectedRow?.image_name || '未选择图像' }} vs {{
                rightSelectedRow?.image_name || '未选择图像' }}</h1>
            <div class="header-actions">
                <el-button @click="resetCompare">重置对比</el-button>
                <el-button @click="swapCompare">交换左右</el-button>
            </div>
        </div>
    </div>
    <div ref="mainRef" class="main" :class="{ 'is-wipe': radio === 'wipe' }">
        <div class="left">
            <MapTools :class="{ 'maptools-bottom-right': radio === 'wipe' }" :map-instance="leftMapInstance" :initial-center="previewView.center"
                :initial-zoom="previewView.zoom" />
            <div id="leftMap"></div>
            <div class="table-panel">
                <div class="table-panel-title">表格A（左图）</div>
                <Table ref="leftTableRef" @row-selected="(row) => getrow(row, 'left')" />
            </div>
        </div>
        <el-divider class="map-divider" direction="vertical" v-show="radio === 'twoScreen'" />
        <div class="right" :style="radio === 'wipe' ? { clipPath: `inset(0 0 0 ${100 - wipeRatio}%)` } : undefined">
            <MapTools v-show="radio === 'twoScreen'" :map-instance="rightMapInstance" :initial-center="previewView.center"
                :initial-zoom="previewView.zoom" />
            <div id="rightMap"></div>
            <div class="table-panel" :class="{ 'table-panel-right': radio === 'wipe' }">
                <div class="table-panel-title">表格B（右图）</div>
                <Table ref="rightTableRef" @row-selected="(row) => getrow(row, 'right')" />
            </div>
        </div>
        <div v-show="radio === 'wipe'" class="wipe-slider" :style="{ left: `${100 - wipeRatio}%` }" @mousedown="startWipeDrag"
            @touchstart.prevent="startWipeDrag">
            <div class="wipe-slider-handle"></div>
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