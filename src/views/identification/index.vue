<script setup>
import { ref, onMounted, onBeforeUnmount, onActivated, nextTick } from 'vue'
import Map from 'ol/Map.js';
import TileLayer from 'ol/layer/Tile.js';
import { XYZ } from 'ol/source';
import ImageLayer from 'ol/layer/Image.js';
import ImageWMS from 'ol/source/ImageWMS.js';
import View from 'ol/View.js';
import { transformExtent, fromLonLat } from 'ol/proj';
import { defaults as defaultControls } from 'ol/control';
import mapTools from '@/components/mapTools.vue';
import ControlPanel from './component/controlPanel.vue';
import LegendPanel from './component/legendPanel.vue';

defineOptions({
  name: 'IdentificationIndexView',
})

const tiandituKey = import.meta.env.VITE_TIANDITU_KEY || ''
const WORKSPACE_NAME = 'change-detection'
const INITIAL_CENTER = fromLonLat([104, 35])
const INITIAL_ZOOM = 4

//初始化页面
const map = ref(null)
const selectedImageLayer = ref(null)
const imageCenter = ref(INITIAL_CENTER)
const imageZoom = ref(INITIAL_ZOOM)
function initMap() {
  if (map.value) {
    return
  }

  map.value = new Map({
    target: 'map',
    controls: defaultControls({
      attribution: false,
      zoom: false,
      rotate: false
    }),
    layers: [
      new TileLayer({
        source: new XYZ({
          url: `https://t0.tianditu.gov.cn/vec_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=vec&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${tiandituKey}`
        }),
      }),
      new TileLayer({
        source: new XYZ({
          url: `https://t0.tianditu.gov.cn/cva_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=cva&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${tiandituKey}`
        }),
      }),
    ],
    view: new View({
      center: INITIAL_CENTER,
      zoom: INITIAL_ZOOM,
    }),
  });
}

function removeSelectedImageLayer() {
  if (!map.value || !selectedImageLayer.value) {
    return
  }

  map.value.removeLayer(selectedImageLayer.value)
  selectedImageLayer.value = null
}

function parseUrl(rawUrl) {
  try {
    return new URL(rawUrl, window.location.origin)
  } catch {
    return null
  }
}

function extractGeoserverPath(pathname = '') {
  const geoserverPrefix = '/geoserver'
  const startIndex = pathname.indexOf(geoserverPrefix)
  if (startIndex === -1) {
    return ''
  }

  return pathname.slice(startIndex)
}

function normalizeWmsServiceUrl(parsedUrl, rawUrl) {
  if (!parsedUrl) {
    return rawUrl.split('?')[0]
  }

  const geoserverPath = extractGeoserverPath(parsedUrl.pathname)
  if (geoserverPath) {
    return geoserverPath
  }

  return parsedUrl.pathname
}

function resolveLayerName(layerName) {
  if (!layerName) {
    return ''
  }

  if (layerName.includes(':')) {
    return layerName
  }

  return `${WORKSPACE_NAME}:${layerName}`
}

function parseWmsConfig(currentImage) {
  const rawUrl = currentImage?.wms_url
  const layerName = currentImage?.layer_name

  if (!rawUrl || !layerName) {
    return null
  }

  const parsedUrl = parseUrl(rawUrl)
  const serviceUrl = normalizeWmsServiceUrl(parsedUrl, rawUrl)

  const queryLayers = parsedUrl?.searchParams.get('layers') || parsedUrl?.searchParams.get('LAYERS')
  const queryFormat = parsedUrl?.searchParams.get('format') || parsedUrl?.searchParams.get('FORMAT')
  const queryTransparent = parsedUrl?.searchParams.get('transparent') || parsedUrl?.searchParams.get('TRANSPARENT')

  return {
    serviceUrl,
    params: {
      LAYERS: resolveLayerName(queryLayers || layerName),
      FORMAT: queryFormat || 'image/png',
      TRANSPARENT: queryTransparent ?? true,
    },
  }
}

function fitToImageBbox(currentImage) {
  const bbox = currentImage?.bbox
  if (!map.value || !Array.isArray(bbox) || bbox.length !== 4) {
    return
  }

  const extent4326 = bbox.map(Number)
  if (extent4326.some(Number.isNaN)) {
    return
  }

  const view = map.value.getView()
  const projection = view.getProjection()
  const extent = transformExtent(extent4326, 'EPSG:4326', projection)

  view.fit(extent, {
    padding: [40, 40, 40, 40],
    duration: 500,
    maxZoom: 11,
    callback: (isFinished) => {
      if (!isFinished || !map.value) {
        return
      }

      const currentView = map.value.getView()
      const center = currentView.getCenter()
      const zoom = currentView.getZoom()

      if (center) {
        imageCenter.value = center
      }
      if (zoom != null) {
        imageZoom.value = zoom
      }
    }
  })
}

function destroyMap() {
  removeSelectedImageLayer()

  if (!map.value) {
    return
  }

  map.value.setTarget(null)
  map.value = null
}

onMounted(() => {
  initMap()
})

onActivated(() => {
  nextTick(() => {
    if (!map.value) {
      initMap()
      return
    }
    map.value.updateSize()
  })
})

onBeforeUnmount(() => {
  destroyMap()
})

//加载影像到地图
function loadImageToMap(currentImage) {
  if(!currentImage) {
    removeSelectedImageLayer()
    return
  }
  if (!map.value) {
    return
  }

  const wmsConfig = parseWmsConfig(currentImage)
  if (!wmsConfig?.serviceUrl) {
    console.warn('缺少有效的 wms_url 或 layer_name')
    return
  }

  removeSelectedImageLayer()

  selectedImageLayer.value = new ImageLayer({
    source: new ImageWMS({
      url: wmsConfig.serviceUrl,
      params: {
        ...wmsConfig.params,
      },
      serverType: 'geoserver',
      crossOrigin: 'anonymous',
      ratio: 1,
    }),
    opacity: 0.9,
  })

  map.value.addLayer(selectedImageLayer.value)
  fitToImageBbox(currentImage)
}
// ===================== 地物识别按钮点击事件 =====================
function identify(selectedImage) {
  if (!selectedImage) {
    alert('请先选择影像再进行地物识别')
    return
  }

  alert(`地物识别功能待实现：${selectedImage.image_name}`)
}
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
    <div id="map" />
    <ControlPanel
      @select-image="loadImageToMap"
      @identify="identify"
    />
    <div class="right-panel-stack">
      <LegendPanel />
      <mapTools
        :map-instance="map"
        :initial-center="imageCenter"
        :initial-zoom="imageZoom"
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

#map {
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
