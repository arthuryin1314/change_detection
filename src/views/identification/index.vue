<script setup lang="ts">
import { computed, ref, shallowRef, onMounted, onBeforeUnmount, onActivated, nextTick, watch } from 'vue'
import { isAxiosError } from 'axios'
import { ElMessage } from 'element-plus'
import Map from 'ol/Map.js';
import TileLayer from 'ol/layer/Tile.js';
import { XYZ } from 'ol/source';
import ImageLayer from 'ol/layer/Image.js';
import ImageWMS from 'ol/source/ImageWMS.js';
import ImageStatic from 'ol/source/ImageStatic'
import View from 'ol/View.js';
import { transformExtent, fromLonLat } from 'ol/proj';
import { defaults as defaultControls } from 'ol/control';
import type { Coordinate } from 'ol/coordinate.js'
import mapTools from '@/components/mapTools.vue';
import ControlPanel from './component/controlPanel.vue';
import LegendPanel from './component/legendPanel.vue';
import { segmentImage } from '@/api/segment'
import type { ApiResponse } from '@/types/common'
import type { ImageRecord } from '@/types/image'
import type { SegmentPayload } from '@/types/segment'

defineOptions({
  name: 'IdentificationIndexView',
})

const tiandituKey = import.meta.env.VITE_TIANDITU_KEY || ''
const WORKSPACE_NAME = 'change-detection'
const INITIAL_CENTER = fromLonLat([104, 35])
const INITIAL_ZOOM = 4
const SEGMENT_CLASS_ID_MAP: Readonly<Partial<Record<string, number>>> = Object.freeze({
  water: 1,
  forest: 2,
  road: 3,
  planting: 4,
  buildingStructure: 5,
})
const SEGMENT_LONG_SIDE = 1024
const SEGMENT_MAX_SIZE = 4096
type ImageBbox = [number, number, number, number]

//初始化页面
const map = shallowRef<Map | null>(null)
const selectedImageLayer = shallowRef<ImageLayer<ImageWMS> | null>(null)
const resultLayer = shallowRef<ImageLayer<ImageStatic> | null>(null)
const resultOpacity = ref<number>(0.7)
const checkedLegends = ref<string[]>(['buildingStructure', 'water', 'planting', 'forest', 'road', 'other'])
const imageCenter = ref<Coordinate>(INITIAL_CENTER)
const imageZoom = ref<number>(INITIAL_ZOOM)
const currentSelectedImage = ref<ImageRecord | null>(null)
const hasResult = computed(() => !!resultLayer.value)
const selectedClassIds = computed<number[]>(() => (
  checkedLegends.value
    .map((className: string) => SEGMENT_CLASS_ID_MAP[className])
    .filter((classId): classId is number => Number.isInteger(classId))
))
let segmentRequestSeq: number = 0
const isIdentifying = ref<boolean>(false)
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
      new TileLayer<XYZ>({
        source: new XYZ({
          url: `https://t0.tianditu.gov.cn/vec_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=vec&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=${tiandituKey}`
        }),
      }),
      new TileLayer<XYZ>({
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

function removeResultLayer() {
  if (!map.value || !resultLayer.value) {
    return
  }

  map.value.removeLayer(resultLayer.value)
  resultLayer.value = null
}

function clearResultLayer() {
  segmentRequestSeq += 1
  isIdentifying.value = false
  removeResultLayer()
}

function parseUrl(rawUrl: string): URL | null {
  try {
    return new URL(rawUrl, window.location.origin)
  } catch {
    return null
  }
}

function extractGeoserverPath(pathname: string = ''): string {
  const geoserverPrefix = '/geoserver'
  const startIndex = pathname.indexOf(geoserverPrefix)
  if (startIndex === -1) {
    return ''
  }

  return pathname.slice(startIndex)
}

function normalizeWmsServiceUrl(parsedUrl: URL | null, rawUrl: string): string {
  if (!parsedUrl) {
    return rawUrl.split('?')[0]
  }

  const geoserverPath = extractGeoserverPath(parsedUrl.pathname)
  if (geoserverPath) {
    return geoserverPath
  }

  return parsedUrl.pathname
}

function resolveLayerName(layerName: string | null | undefined): string {
  if (!layerName) {
    return ''
  }

  if (layerName.includes(':')) {
    return layerName
  }

  return `${WORKSPACE_NAME}:${layerName}`
}

function parseWmsConfig(currentImage: ImageRecord) {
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

function normalizeImageBbox(currentImage: ImageRecord): ImageBbox | null {
  const rawBbox = currentImage.bbox as ImageRecord['bbox'] | string
  const bboxValues = Array.isArray(rawBbox)
    ? rawBbox
    : (typeof rawBbox === 'string' ? rawBbox.split(',') : [])
  const bbox = bboxValues.map(Number)

  if (bbox.length !== 4 || bbox.some(value => !Number.isFinite(value))) {
    return null
  }

  const [minX, minY, maxX, maxY] = bbox
  if (maxX <= minX || maxY <= minY) {
    return null
  }

  return bbox as ImageBbox
}

function calculateSegmentSize(bbox: ImageBbox): Pick<SegmentPayload, 'width' | 'height'> {
  const bboxWidth = bbox[2] - bbox[0]
  const bboxHeight = bbox[3] - bbox[1]
  const longSide = Math.min(SEGMENT_LONG_SIDE, SEGMENT_MAX_SIZE)

  if (bboxWidth >= bboxHeight) {
    return {
      width: longSide,
      height: Math.min(SEGMENT_MAX_SIZE, Math.max(1, Math.round(longSide * bboxHeight / bboxWidth))),
    }
  }

  return {
    width: Math.min(SEGMENT_MAX_SIZE, Math.max(1, Math.round(longSide * bboxWidth / bboxHeight))),
    height: longSide,
  }
}

function fitToImageBbox(currentImage: ImageRecord) {
  const extent4326 = normalizeImageBbox(currentImage)
  if (!map.value || !extent4326) {
    return
  }

  const view: View = map.value.getView()
  const projection = view.getProjection()
  const extent = transformExtent(extent4326, 'EPSG:4326', projection)

  view.fit(extent, {
    padding: [40, 40, 40, 40],
    duration: 500,
    maxZoom: 11,
    callback: (isFinished: boolean) => {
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
  segmentRequestSeq += 1
  removeResultLayer()
  removeSelectedImageLayer()

  if (!map.value) {
    return
  }

  map.value.setTarget()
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
function loadImageToMap(currentImage: ImageRecord | null) {
  segmentRequestSeq += 1
  isIdentifying.value = false
  currentSelectedImage.value = currentImage ?? null
  if(!currentImage) {
    removeResultLayer()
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

  removeResultLayer()
  removeSelectedImageLayer()

  selectedImageLayer.value = new ImageLayer<ImageWMS>({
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
async function identify(selectedImage: ImageRecord | null): Promise<void> {
  if (!selectedImage) {
    ElMessage.warning('请先选择影像再进行地物识别')
    return
  }
  if (!map.value) {
    ElMessage.warning('地图尚未初始化完成')
    return
  }
  const imageBbox = normalizeImageBbox(selectedImage)
  if (!imageBbox) {
    ElMessage.warning('影像范围数据异常，无法进行地物识别')
    return
  }

  isIdentifying.value = true
  const requestSeq = ++segmentRequestSeq

  try {
    const bboxStr = imageBbox.join(',')
    const { width, height } = calculateSegmentSize(imageBbox)

    const response = await segmentImage({
      image_id: selectedImage.id,
      bbox: bboxStr,
      width,
      height,
      srs: 'EPSG:4326',
      classes: selectedClassIds.value,
    })

    if (requestSeq !== segmentRequestSeq) {
      return
    }

    const result = response.data?.data
    const imageData = result?.image

    if (!imageData) {
      throw new Error('推理结果数据格式异常')
    }

    removeResultLayer()

    const extent = transformExtent(imageBbox, 'EPSG:4326', 'EPSG:3857')
    resultLayer.value = new ImageLayer<ImageStatic>({
      source: new ImageStatic({
        url: imageData,
        imageExtent: extent,
        projection: 'EPSG:3857',
      }),
      opacity: resultOpacity.value,
      zIndex: 10,
    })

    map.value.addLayer(resultLayer.value)
  } catch (error) {
    if (requestSeq !== segmentRequestSeq) {
      return
    }

    let message = '地物识别失败'
    if (isAxiosError<ApiResponse<unknown>>(error)) {
      message = error.response?.data?.message || error.message || message
    } else if (error instanceof Error) {
      message = error.message || message
    }
    ElMessage.error(message)
  } finally {
    if (requestSeq === segmentRequestSeq) {
      isIdentifying.value = false
    }
  }
}

watch(resultOpacity, (val: number) => {
  resultLayer.value?.setOpacity(val)
})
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
      :is-identifying="isIdentifying"
      :has-result="hasResult"
      @select-image="loadImageToMap"
      @identify="identify"
      @clear-result="clearResultLayer"
    />
    <div class="right-panel-stack">
      <LegendPanel
        v-model:opacity="resultOpacity"
        v-model:checked-legends="checkedLegends"
        :has-result="hasResult"
      />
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
