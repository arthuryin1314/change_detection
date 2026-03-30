<script setup>
import { ref, onMounted, onBeforeUnmount, watch } from 'vue'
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
//初始化页面
const value1 = ref(false)
const INITIAL_CENTER = fromLonLat([104, 35])
const INITIAL_ZOOM = 4

const leftMapInstance = ref(null)
const rightMapInstance = ref(null)
const leftSelectedLayer = ref(null)
const rightSelectedLayer = ref(null)
const leftSelectedRow = ref(null)
const rightSelectedRow = ref(null)
const leftTableRef = ref(null)
const rightTableRef = ref(null)
const syncListenerKeys = ref([])
const isSyncingView = ref(false)
const previewView = ref({
    center: INITIAL_CENTER,
    zoom: INITIAL_ZOOM,
})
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
    clearSyncListeners()
})

watch(value1, (enabled) => {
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
//加载选择的数据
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

function parseUrl(rawUrl) {
    try {
        return new URL(rawUrl, window.location.origin)
    } catch {
        return null
    }
}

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

function fitToRowBbox(mapInstance, row) {
    const bbox = row?.bbox
    if (!mapInstance || !Array.isArray(bbox) || bbox.length !== 4) return

    const extent4326 = bbox.map(Number)
    if (extent4326.some(Number.isNaN)) return

    const view = mapInstance.getView()
    const projection = view.getProjection()
    const extent = transformExtent(extent4326, 'EPSG:4326', projection)

    view.fit(extent, {
        padding: [40, 40, 40, 40],
        duration: 500,
        maxZoom: 18,
        callback: () => {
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

function clearSyncListeners() {
    if (!syncListenerKeys.value.length) return
    unByKey(syncListenerKeys.value)
    syncListenerKeys.value = []
}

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

function removeSelectedLayer(side) {
    const isLeft = side === 'left'
    const mapRef = isLeft ? leftMapInstance : rightMapInstance
    const layerRef = isLeft ? leftSelectedLayer : rightSelectedLayer
    const mapInstance = mapRef.value

    if (!mapInstance || !layerRef.value) return
    mapInstance.removeLayer(layerRef.value)
    layerRef.value = null
}

function resetSingleMapView(mapInstance) {
    if (!mapInstance) return
    const view = mapInstance.getView()
    view.setCenter(INITIAL_CENTER)
    view.setZoom(INITIAL_ZOOM)
}

function updateSelectedRow(side, row) {
    if (side === 'left') {
        leftSelectedRow.value = row ?? null
        return
    }
    rightSelectedRow.value = row ?? null
}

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

function swapCompare() {
    const currentLeftRow = leftSelectedRow.value
    const currentRightRow = rightSelectedRow.value

    applyRowToSide('left', currentRightRow)
    applyRowToSide('right', currentLeftRow)
}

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
    fitToRowBbox(mapInstance, row)
}

function getrow(row, side) {
    updateSelectedRow(side, row)

    if (!row) {
        removeSelectedLayer(side)
        return
    }

    loadRowToMap(row, side)
}
</script>
<template>
    <div class="header">
        <div class="header-control">
            <div class="header-sync">
                <span class="header-label">同步缩放</span>
                <el-switch v-model="value1" inline-prompt />
                <el-radio-group v-model="radio">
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
    <div class="main">
        <div class="left">
            <MapTools :map-instance="leftMapInstance" :initial-center="previewView.center"
                :initial-zoom="previewView.zoom" />
            <div id="leftMap"></div>
            <div class="table-panel">
                <div class="table-panel-title">表格A（左图）</div>
                <Table ref="leftTableRef" @row-selected="(row) => getrow(row, 'left')" />
            </div>
        </div>
        <el-divider class="map-divider" direction="vertical" />
        <div class="right">
            <MapTools :map-instance="rightMapInstance" :initial-center="previewView.center"
                :initial-zoom="previewView.zoom" />
            <div id="rightMap"></div>
            <div class="table-panel">
                <div class="table-panel-title">表格B（右图）</div>
                <Table ref="rightTableRef" @row-selected="(row) => getrow(row, 'right')" />
            </div>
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
}

.left,
.right {
    flex: 1;
    height: 100%;
    position: relative;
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
</style>