<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, shallowRef, watch } from 'vue'
import type Map from 'ol/Map.js'
import type RenderEvent from 'ol/render/Event.js'
import ImageLayer from 'ol/layer/Image.js'
import ImageStatic from 'ol/source/ImageStatic.js'
import { get as getProjection, transformExtent } from 'ol/proj.js'
import BaseOlMap from '@/components/map/BaseOlMap.vue'
import {
  buildClassificationRenderParams,
  classificationRenderError,
  createClassificationImageSource,
  type ClassificationRenderGrid,
} from '@/utils/map/classificationRender'
import type { MapScene } from '@/stores/mapView'
import {
  getChangeHistoryArtifact,
  getChangeHistoryDownloadZip,
  getChangeResultArtifact,
  getChangeResultArtifacts,
  getChangeResultDownloadZip,
} from '@/api/change/classification'
import { renderIdentificationResult } from '@/api/identification/results'
import { AREA_UNIT_LABELS, formatAreaFromM2 } from '@/utils/result/areaUnits'
import { downloadBlob } from '@/utils/file/download'
import { getDownloadError, getRequestError } from '@/utils/http/apiError'
import type { AreaUnit } from '@/types/common'
import { canShowChangeMap, changeMappingInProgress } from '@/utils/change/classificationProgress'
import { markClassificationChangeVisible } from '@/utils/change/classificationTiming'
import type {
  ChangeArtifactDescriptor,
  ChangeResultArtifacts,
  ChangeResultDetail,
} from '@/types/change/classification'
import {
  buildTransitionEntries,
  hasTransitionSnapshot,
  legacyTransitionMessage,
  transitionTotals,
  type TransitionEntry,
  type TransitionLegendItem,
} from '@/utils/change/changeResultVisualization'

type VisualizationMode = 'transition' | 'before' | 'after' | 'overlay'
type ClassificationPeriod = 'before' | 'after'
type TransitionPart = 'manifest' | 'visualization_png' | 'legend'

const classificationPeriods = ['before', 'after'] as const
const classificationLabels = { before: '变化前', after: '变化后' }
const classificationState = reactive<Record<ClassificationPeriod, { loading: boolean; error: string | null }>>({
  before: { loading: false, error: null },
  after: { loading: false, error: null },
})
const transitionFileParts = ['visualization_png', 'legend'] as const
const transitionParts = ['manifest', ...transitionFileParts] as const
const transitionLabels: Record<TransitionPart, string> = {
  manifest: '变化结果图',
  visualization_png: '变化结果图',
  legend: '转移图例',
}
const transitionState = reactive<Record<TransitionPart, { loading: boolean; error: string | null }>>({
  manifest: { loading: false, error: null },
  visualization_png: { loading: false, error: null },
  legend: { loading: false, error: null },
})

const props = defineProps<{
  result: ChangeResultDetail
  unit: AreaUnit
  scene: MapScene
  resourceSource: 'current' | 'history'
}>()

const mapInstance = shallowRef<Map | null>(null)
const activeMode = shallowRef<VisualizationMode>('transition')
const selectedCode = shallowRef<number | null>(null)
const transitionUrl = shallowRef<string | null>(null)
const highlightedTransitionUrl = shallowRef<string | null>(null)
const transitionBlob = shallowRef<Blob | null>(null)
const beforeUrl = shallowRef<string | null>(null)
const afterUrl = shallowRef<string | null>(null)
const legend = shallowRef<TransitionLegendItem[] | null>(null)
const artifacts = shallowRef<ChangeResultArtifacts | null>(null)
const downloadBusy = shallowRef<ArtifactKey | 'zip' | null>(null)
const downloadError = shallowRef<string | null>(null)
const transitionLayers: ImageLayer<ImageStatic>[] = []
const ownedUrls = new Set<string>()
let requestRevision = 0
let highlightRevision = 0
let abortController: AbortController | null = null
let downloadController: AbortController
let mapFitted = false
let visibleMapping: string | undefined
type ArtifactKey = 'transition_geotiff' | 'visualization_png' | 'legend'

const resultGrid = computed<ClassificationRenderGrid | null>(() => {
  const grid = props.result.grid
  if (
    grid === undefined
    || typeof grid.crs !== 'string'
    || !Array.isArray(grid.bounds)
    || grid.bounds.length !== 4
    || grid.bounds.some(value => !Number.isFinite(value))
  ) return null
  const [minX, minY, maxX, maxY] = grid.bounds
  if (maxX <= minX || maxY <= minY) return null
  return { crs: grid.crs, bounds: [minX, minY, maxX, maxY] }
})

const legacyMessage = computed(() => legacyTransitionMessage(props.result))
const mapAvailable = computed(() => canShowChangeMap(props.result.mapping_status))
const hasDownloads = computed(() => descriptor('transition_geotiff') !== null
  || descriptor('visualization_png') !== null || descriptor('legend') !== null)
const zipAvailable = computed(() => props.result.mapping_status == null
  || (!changeMappingInProgress(props.result.mapping_status)
    && descriptor('transition_geotiff') !== null
    && descriptor('visualization_png') !== null && descriptor('legend') !== null))
const entries = computed<TransitionEntry[]>(() => buildTransitionEntries(props.result, legend.value))
const totals = computed(() => transitionTotals(props.result))
const visibleTransitionUrl = computed(() => {
  if (activeMode.value === 'transition') return highlightedTransitionUrl.value ?? transitionUrl.value
  return activeMode.value === 'overlay' ? transitionUrl.value : null
})
const visibleBeforeUrl = computed(() => (
  activeMode.value === 'before' || activeMode.value === 'overlay' ? beforeUrl.value : null
))
const visibleAfterUrl = computed(() => (
  activeMode.value === 'after' || activeMode.value === 'overlay' ? afterUrl.value : null
))
const transitionLoading = computed(() => transitionParts.some(part => transitionState[part].loading))
const legendLoading = computed(() => transitionState.manifest.loading || transitionState.legend.loading)
const mapLoading = computed(() => {
  const mode = activeMode.value
  return ((mode === 'transition' || mode === 'overlay')
    && (transitionState.manifest.loading || transitionState.visualization_png.loading))
    || ((mode === 'before' || mode === 'overlay') && classificationState.before.loading)
    || ((mode === 'after' || mode === 'overlay') && classificationState.after.loading)
})
const mapExtent = computed(() => {
  const grid = resultGrid.value
  if (grid === null) return null
  const projection = getProjection(grid.crs)
  if (projection === null) return null
  try {
    return transformExtent(grid.bounds, projection, 'EPSG:3857')
  } catch {
    return null
  }
})
const projectionUnavailable = computed(() => resultGrid.value !== null && mapExtent.value === null)
const legendUnavailable = computed(() => (
  hasTransitionSnapshot(props.result) && !legendLoading.value && legend.value === null
  && transitionState.legend.error === null && transitionState.manifest.error === null
))

function descriptor(name: ArtifactKey): ChangeArtifactDescriptor | null {
  const value = artifacts.value?.[name]
  return value === undefined ? null : value
}

function releaseUrl(target: { value: string | null }): void {
  const url = target.value
  if (url === null) return
  URL.revokeObjectURL(url)
  ownedUrls.delete(url)
  target.value = null
}

function releaseImages(): void {
  releaseUrl(transitionUrl)
  releaseUrl(highlightedTransitionUrl)
  transitionBlob.value = null
  releaseUrl(beforeUrl)
  releaseUrl(afterUrl)
}

function createUrl(blob: Blob): string {
  const url = URL.createObjectURL(blob)
  ownedUrls.add(url)
  return url
}

function parseLegend(value: unknown): TransitionLegendItem[] | null {
  if (typeof value !== 'object' || value === null) return null
  const transitions = (value as { transitions?: unknown }).transitions
  if (!Array.isArray(transitions)) return null
  const parsed: TransitionLegendItem[] = []
  for (const item of transitions) {
    if (typeof item !== 'object' || item === null) continue
    const candidate = item as Record<string, unknown>
    const before = candidate.before
    const after = candidate.after
    if (
      typeof candidate.code !== 'number'
      || typeof candidate.color !== 'string'
      || typeof before !== 'object' || before === null
      || typeof after !== 'object' || after === null
    ) continue
    const beforeValue = before as Record<string, unknown>
    const afterValue = after as Record<string, unknown>
    if (
      typeof beforeValue.id !== 'number' || typeof beforeValue.name !== 'string'
      || typeof afterValue.id !== 'number' || typeof afterValue.name !== 'string'
    ) continue
    parsed.push({
      code: candidate.code,
      color: candidate.color,
      before: { id: beforeValue.id, name: beforeValue.name, color: typeof beforeValue.color === 'string' ? beforeValue.color : undefined },
      after: { id: afterValue.id, name: afterValue.name, color: typeof afterValue.color === 'string' ? afterValue.color : undefined },
    })
  }
  return parsed
}

function renderSize(): { width: number; height: number } {
  const visual = descriptor('visualization_png')
  const grid = props.result.grid
  const width = visual?.width || grid?.width || 1024
  const height = visual?.height || grid?.height || 1024
  const scale = Math.min(1, 1600 / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

function fetchArtifact(result: ChangeResultDetail, filename: string, signal: AbortSignal): Promise<Blob> {
  return props.resourceSource === 'history'
    ? getChangeHistoryArtifact(result.result_id, filename, signal)
    : getChangeResultArtifact(result.request_id, filename, signal)
}

async function loadTransitionImage(result: ChangeResultDetail, filename: string, signal: AbortSignal, revision: number): Promise<void> {
  const blob = await fetchArtifact(result, filename, signal)
  if (revision !== requestRevision || signal.aborted) return
  transitionBlob.value = blob
  transitionUrl.value = createUrl(blob)
  const selected = entries.value.find(entry => entry.code === selectedCode.value)
  if (selected !== undefined) void buildHighlight(selected, highlightRevision)
}

async function loadTransitionLegend(result: ChangeResultDetail, filename: string, signal: AbortSignal, revision: number): Promise<void> {
  const blob = await fetchArtifact(result, filename, signal)
  const text = await blob.text()
  if (revision !== requestRevision || signal.aborted) return
  legend.value = parseLegend(JSON.parse(text))
}

function loadTransitionFiles(): void {
  for (const part of transitionFileParts) {
    if (descriptor(part) !== null) void loadTransitionPart(part)
  }
}

async function loadTransitionPart(part: TransitionPart): Promise<void> {
  const state = transitionState[part]
  if (abortController === null || state.loading) return
  const { signal } = abortController
  const result = props.result
  const revision = requestRevision
  state.loading = true
  state.error = null
  try {
    if (part === 'manifest') {
      const metadata = await getChangeResultArtifacts(result.request_id, signal)
      if (revision !== requestRevision || signal.aborted) return
      artifacts.value = metadata
      loadTransitionFiles()
    } else {
      const file = descriptor(part)
      if (file === null) return
      if (part === 'visualization_png' && transitionUrl.value === null) {
        await loadTransitionImage(result, file.filename, signal, revision)
      }
      if (part === 'legend' && legend.value === null) {
        await loadTransitionLegend(result, file.filename, signal, revision)
      }
    }
  } catch (reason) {
    if (revision !== requestRevision || signal.aborted) return
    const failure = getRequestError(reason, `${transitionLabels[part]}暂时打不开`, 'map')
    if (!failure.notified && failure.kind !== 'cancelled') {
      state.error = `${failure.message.replace(/[。！]$/, '')}。变化面积表仍可查看。`
    }
  } finally {
    if (revision === requestRevision) state.loading = false
  }
}

async function loadClassificationImage(period: ClassificationPeriod, result: ChangeResultDetail, signal: AbortSignal, revision: number): Promise<void> {
  const grid = resultGrid.value
  const state = classificationState[period]
  if (grid === null || state.loading) return
  state.loading = true
  const size = renderSize()
  const classes = result.classes.map(item => item.id)
  const params = buildClassificationRenderParams(grid, size, classes)
  try {
    const blob = await renderIdentificationResult(result[period].result_id, params, signal)
    if (revision !== requestRevision || signal.aborted) return
    const target = period === 'before' ? beforeUrl : afterUrl
    releaseUrl(target)
    target.value = createUrl(blob)
    state.error = null
  } catch (reason) {
    if (revision === requestRevision && !signal.aborted) {
      const label = classificationLabels[period]
      state.error = classificationRenderError(reason, `${label}的分类图`, `重试${label}分类`)
    }
  } finally {
    if (revision === requestRevision) state.loading = false
  }
}

function requestClassificationImage(period: ClassificationPeriod): void {
  if (abortController === null) return
  void loadClassificationImage(period, props.result, abortController.signal, requestRevision)
}

function loadVisibleClassifications(): void {
  const mode = activeMode.value
  if (mode === 'transition' || !hasTransitionSnapshot(props.result)) return
  for (const period of mode === 'overlay' ? classificationPeriods : [mode]) {
    const url = period === 'before' ? beforeUrl.value : afterUrl.value
    if (url === null && classificationState[period].error === null) requestClassificationImage(period)
  }
}

function loadResources(result: ChangeResultDetail): void {
  requestRevision += 1
  abortController?.abort()
  abortController = new AbortController()
  for (const period of classificationPeriods) {
    classificationState[period].loading = false
    classificationState[period].error = null
  }
  for (const part of transitionParts) {
    transitionState[part].loading = false
    transitionState[part].error = null
  }
  releaseImages()
  artifacts.value = result.artifacts ?? null
  legend.value = null
  selectedCode.value = null
  highlightRevision += 1
  if (!mapAvailable.value || !hasTransitionSnapshot(result)) return
  if (artifacts.value === null && props.resourceSource === 'current') void loadTransitionPart('manifest')
  else loadTransitionFiles()
  loadVisibleClassifications()
}

function onMapReady(map: Map, restored: boolean): void {
  mapFitted = restored
  mapInstance.value = map
}

function onMapDestroyed(): void {
  removeLayers()
  mapInstance.value = null
}

function removeLayers(): void {
  const map = mapInstance.value
  if (map === null) return
  for (const layer of transitionLayers.splice(0)) map.removeLayer(layer)
}

function addLayer(url: string | null, opacity: number, zIndex: number, kind: 'transition' | 'classification'): void {
  const map = mapInstance.value
  const grid = resultGrid.value
  if (map === null || grid === null || url === null) return
  const projection = getProjection(grid.crs)
  if (projection === null) return
  const layer = new ImageLayer({
    source: kind === 'classification'
      ? createClassificationImageSource(url, grid)
      : new ImageStatic({ url, imageExtent: grid.bounds, projection }),
    opacity,
    zIndex,
  })
  if (kind === 'transition' && props.resourceSource === 'current') {
    const result = props.result
    const identity = `${result.request_id}:${result.result_id}:${result.mapping_attempt_id ?? ''}`
    if (visibleMapping !== identity) {
      const revision = requestRevision
      let waitingForFrame = false
      const recordDisplay = (event: RenderEvent) => {
        const canvas = event.context?.canvas
        if (waitingForFrame || canvas === undefined || !('isConnected' in canvas)) return
        waitingForFrame = true
        // OpenLayers attaches the canvas after the layer's postrender event.
        window.requestAnimationFrame(() => {
          waitingForFrame = false
          if (!canvas.isConnected || revision !== requestRevision || !transitionLayers.includes(layer)
            || url !== visibleTransitionUrl.value || visibleMapping === identity) return
          layer.un('postrender', recordDisplay)
          visibleMapping = identity
          markClassificationChangeVisible('transition-map-visible', result)
        })
      }
      layer.on('postrender', recordDisplay)
    }
  }
  map.addLayer(layer)
  transitionLayers.push(layer)
}

function updateMapLayers(): void {
  removeLayers()
  const transitionOpacity = selectedCode.value === null ? 0.9 : 1
  if (activeMode.value === 'overlay') {
    addLayer(visibleBeforeUrl.value, 0.48, 20, 'classification')
    addLayer(visibleAfterUrl.value, 0.64, 21, 'classification')
    addLayer(visibleTransitionUrl.value, 0.88, 22, 'transition')
  } else {
    addLayer(visibleBeforeUrl.value, 0.95, 20, 'classification')
    addLayer(visibleAfterUrl.value, 0.95, 20, 'classification')
    addLayer(visibleTransitionUrl.value, transitionOpacity, 20, 'transition')
  }
  const map = mapInstance.value
  if (map !== null && mapExtent.value !== null && !mapFitted) {
    map.getView().fit(mapExtent.value, {
      padding: [42, 42, 42, 42],
      maxZoom: 16,
      duration: 0,
    })
    mapFitted = true
  }
}

function selectEntry(entry: TransitionEntry): void {
  selectedCode.value = entry.code
  activeMode.value = 'transition'
  highlightRevision += 1
  void buildHighlight(entry, highlightRevision)
  const row = document.getElementById(`transition-row-${entry.code}`)
  row?.scrollIntoView({ block: 'nearest' })
}

function parseHexColor(value: string): [number, number, number] | null {
  const match = /^#([0-9a-f]{6})$/i.exec(value)
  if (match === null) return null
  return [
    Number.parseInt(match[1].slice(0, 2), 16),
    Number.parseInt(match[1].slice(2, 4), 16),
    Number.parseInt(match[1].slice(4, 6), 16),
  ]
}

async function buildHighlight(entry: TransitionEntry, revision: number): Promise<void> {
  const source = transitionBlob.value
  const sourceUrl = transitionUrl.value
  if (source === null || sourceUrl === null || typeof createImageBitmap !== 'function') return
  const color = parseHexColor(entry.color)
  if (color === null) return
  try {
    const bitmap = await createImageBitmap(source)
    if (revision !== highlightRevision) {
      bitmap.close()
      return
    }
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    const context = canvas.getContext('2d')
    if (context === null) {
      bitmap.close()
      return
    }
    context.drawImage(bitmap, 0, 0)
    bitmap.close()
    const image = context.getImageData(0, 0, canvas.width, canvas.height)
    for (let index = 0; index < image.data.length; index += 4) {
      const matches = image.data[index] === color[0]
        && image.data[index + 1] === color[1]
        && image.data[index + 2] === color[2]
        && image.data[index + 3] > 0
      if (!matches) image.data[index + 3] = Math.round(image.data[index + 3] * 0.12)
    }
    context.putImageData(image, 0, 0)
    const highlightedBlob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))
    if (highlightedBlob === null || revision !== highlightRevision || transitionUrl.value !== sourceUrl) return
    releaseUrl(highlightedTransitionUrl)
    highlightedTransitionUrl.value = createUrl(highlightedBlob)
  } catch {
    // The original artifact remains visible when a browser lacks canvas support.
  }
}

function formatCount(value: number): string {
  return new Intl.NumberFormat('zh-CN').format(value)
}

async function download(name: ArtifactKey | 'zip'): Promise<void> {
  if (downloadBusy.value !== null || (name === 'zip' && !zipAvailable.value)) return
  const { result, resourceSource } = props
  const { signal } = downloadController
  const filename = name === 'zip'
    ? `变化检测结果-${result.result_id}.zip`
    : descriptor(name)?.filename
  if (filename === undefined) return
  downloadBusy.value = name
  downloadError.value = null
  try {
    const blob = await (name === 'zip'
      ? resourceSource === 'history'
        ? getChangeHistoryDownloadZip(result.result_id, signal)
        : getChangeResultDownloadZip(result.request_id, signal)
      : fetchArtifact(result, filename, signal))
    if (!signal.aborted) downloadBlob(blob, filename)
  } catch (reason) {
    const fallback = name === 'zip' ? 'ZIP 下载失败，请稍后再点“下载全部 ZIP”。' : '这次没有下载成功，请稍后重新下载。'
    const failure = await getDownloadError(reason, fallback, '下载超时，请稍后重新下载。', 'download')
    if (!signal.aborted && failure !== null) downloadError.value = failure.message
  } finally {
    if (!signal.aborted) downloadBusy.value = null
  }
}

const resultIdentity = [
  () => props.resourceSource,
  () => props.result.result_id,
  () => props.result.request_id,
] as const

watch(resultIdentity, (_, __, onCleanup) => {
  const controller = new AbortController()
  downloadController = controller
  downloadBusy.value = null
  downloadError.value = null
  onCleanup(() => controller.abort())
}, { immediate: true })

watch(
  [
    ...resultIdentity,
    mapAvailable,
    () => props.result.mapping_attempt_id,
    () => props.result.artifacts?.artifact_version,
    () => props.result.artifacts?.transition_geotiff?.filename,
    () => props.result.artifacts?.visualization_png?.filename,
    () => props.result.artifacts?.legend?.filename,
    () => props.result.mapping_status == null ? props.result : undefined,
  ],
  () => loadResources(props.result),
  { immediate: true },
)
watch(activeMode, loadVisibleClassifications)
watch(
  [mapInstance, visibleTransitionUrl, visibleBeforeUrl, visibleAfterUrl, activeMode, selectedCode],
  updateMapLayers,
)

onBeforeUnmount(() => {
  requestRevision += 1
  highlightRevision += 1
  abortController?.abort()
  removeLayers()
  releaseImages()
  for (const url of ownedUrls) URL.revokeObjectURL(url)
  ownedUrls.clear()
})
</script>

<template>
  <section
    v-if="mapAvailable || hasDownloads || downloadBusy !== null"
    class="visualization-panel"
  >
    <header class="visualization-heading">
      <div>
        <p class="visualization-kicker">
          DIRECTED TRANSITIONS
        </p>
        <h3>{{ mapAvailable ? '变化结果可视化' : '当前可下载的文件' }}</h3>
        <p v-if="mapAvailable">
          主图显示地物从哪一类变成了哪一类，例如从种植土地变成道路。可切换前后分类图对照查看。
        </p>
      </div>
      <div
        v-if="mapAvailable"
        class="mode-tabs"
        role="tablist"
        aria-label="变化结果图层"
      >
        <button
          :class="{ active: activeMode === 'transition' }"
          type="button"
          @click="activeMode = 'transition'"
        >
          转移主图
        </button>
        <button
          :class="{ active: activeMode === 'before' }"
          type="button"
          @click="activeMode = 'before'"
        >
          变化前分类
        </button>
        <button
          :class="{ active: activeMode === 'after' }"
          type="button"
          @click="activeMode = 'after'"
        >
          变化后分类
        </button>
        <button
          :class="{ active: activeMode === 'overlay' }"
          type="button"
          @click="activeMode = 'overlay'"
        >
          前后叠加
        </button>
      </div>
      <div
        v-if="hasDownloads && !transitionLoading && (!mapAvailable || legacyMessage === '')"
        class="download-actions"
      >
        <button
          v-if="descriptor('visualization_png') !== null"
          type="button"
          :disabled="downloadBusy !== null"
          @click="download('visualization_png')"
        >
          下载 PNG
        </button>
        <button
          v-if="descriptor('transition_geotiff') !== null"
          type="button"
          :disabled="downloadBusy !== null"
          @click="download('transition_geotiff')"
        >
          下载 GeoTIFF
        </button>
        <button
          v-if="descriptor('legend') !== null"
          type="button"
          :disabled="downloadBusy !== null"
          @click="download('legend')"
        >
          下载图例
        </button>
        <button
          v-if="zipAvailable"
          type="button"
          :disabled="downloadBusy !== null"
          @click="download('zip')"
        >
          下载全部 ZIP
        </button>
      </div>
    </header>
    <p
      v-if="downloadError !== null"
      class="download-error"
      role="alert"
    >
      {{ downloadError }}
    </p>

    <template
      v-for="period in classificationPeriods"
      :key="period"
    >
      <div
        v-if="classificationState[period].error !== null"
        class="classification-error"
        role="alert"
      >
        <span>{{ classificationState[period].error }}</span>
        <button
          type="button"
          :disabled="classificationState[period].loading"
          @click="requestClassificationImage(period)"
        >
          {{ classificationState[period].loading ? '正在重试…' : `重试${classificationLabels[period]}分类` }}
        </button>
      </div>
    </template>

    <template
      v-for="part in transitionParts"
      :key="part"
    >
      <div
        v-if="mapAvailable && transitionState[part].error !== null"
        class="visualization-state error-state"
        role="alert"
      >
        {{ transitionState[part].error }}
        <el-button
          link
          @click="loadTransitionPart(part)"
        >
          重试加载{{ transitionLabels[part] }}
        </el-button>
      </div>
    </template>
    <div
      v-if="mapAvailable && legacyMessage !== ''"
      class="visualization-state legacy-state"
    >
      {{ legacyMessage }}
    </div>
    <div
      v-else-if="mapAvailable && legendUnavailable"
      class="visualization-state error-state"
    >
      这条结果缺少图例，暂时无法按颜色查看地物变化。仍可查看上方的面积统计。
    </div>
    <div
      v-if="mapAvailable && legacyMessage === ''"
      class="visualization-body"
    >
      <div class="map-frame">
        <BaseOlMap
          :key="result.result_id"
          :scene="scene"
          :view-key="result.result_id"
          :initial-zoom="4"
          @ready="onMapReady"
          @destroyed="onMapDestroyed"
        />
        <span
          v-if="projectionUnavailable"
          class="map-note"
        >地图不支持这张结果图的坐标系，无法显示。请联系开发人员。</span>
        <span
          v-else-if="resultGrid === null && activeMode !== 'transition'"
          class="map-note"
        >缺少定位信息，分类图无法显示。仍可查看上方的变化统计，如需看图，请联系开发人员。</span>
        <span
          v-else-if="mapLoading"
          class="map-note"
          role="status"
        >正在加载所选图层…</span>
        <span
          v-else-if="transitionUrl === null && activeMode === 'transition'"
          class="map-note"
        >暂无变化结果图</span>
      </div>
      <aside class="transition-sidebar">
        <div class="summary-grid">
          <div><span>未变化</span><strong>{{ formatCount(totals.unchangedPixelCount) }}</strong><small>像元</small><em>{{ formatAreaFromM2(totals.unchangedAreaM2, unit) }} {{ AREA_UNIT_LABELS[unit] }}</em></div>
          <div><span>NoData</span><strong>{{ formatCount(totals.nodataPixelCount) }}</strong><small>像元</small><em>{{ formatAreaFromM2(totals.nodataAreaM2, unit) }} {{ AREA_UNIT_LABELS[unit] }}</em></div>
        </div>
        <div class="legend-heading">
          <h4>实际转移图例</h4><span v-if="legend !== null">{{ entries.length }} 项</span>
        </div>
        <p
          v-if="legend === null && legendLoading"
          class="legend-message"
          role="status"
        >
          正在加载转移图例…
        </p>
        <p
          v-else-if="legend !== null && entries.length === 0"
          class="legend-message"
        >
          没有可显示的地物类别变化。
        </p>
        <ul
          v-else-if="entries.length > 0"
          class="legend-list"
        >
          <li
            v-for="entry in entries"
            :key="entry.code"
            :class="{ selected: selectedCode === entry.code }"
          >
            <button
              type="button"
              @click="selectEntry(entry)"
            >
              <span
                class="legend-swatch"
                :style="{ backgroundColor: entry.color }"
              />
              <span class="legend-label">{{ entry.before.name }} → {{ entry.after.name }}</span>
              <span class="legend-count">{{ formatCount(entry.pixelCount) }}</span>
            </button>
          </li>
        </ul>
        <div
          v-if="legend !== null"
          class="stats-heading"
        >
          <h4>转移统计</h4><span>单位：{{ AREA_UNIT_LABELS[unit] }}</span>
        </div>
        <div
          v-if="legend !== null"
          class="stats-scroll"
        >
          <table>
            <thead><tr><th>变化前 → 变化后</th><th>像元数</th><th>面积</th></tr></thead>
            <tbody>
              <tr
                v-for="entry in entries"
                :id="`transition-row-${entry.code}`"
                :key="entry.code"
                :class="{ selected: selectedCode === entry.code }"
              >
                <td>
                  <span
                    class="table-color"
                    :style="{ backgroundColor: entry.color }"
                  />{{ entry.before.name }} → {{ entry.after.name }}
                </td>
                <td>{{ formatCount(entry.pixelCount) }}</td>
                <td>{{ formatAreaFromM2(entry.areaM2, unit) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.visualization-panel {
  margin-top: 18px;
  padding: 18px;
  border: 1px solid #dbe3ee;
  border-radius: 12px;
  background: #fbfdff;
}

.visualization-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
}

.visualization-kicker {
  margin: 0 0 4px;
  color: #2563eb;
  font-size: 11px;
  font-weight: 800;
  letter-spacing: .12em;
}

.visualization-heading h3,
.visualization-heading p {
  margin: 0;
}

.visualization-heading h3 {
  color: #172033;
  font-size: 18px;
}

.visualization-heading p:not(.visualization-kicker) {
  margin-top: 5px;
  color: #667085;
  font-size: 13px;
}

.mode-tabs {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}

.mode-tabs button {
  padding: 7px 10px;
  border: 1px solid #cbd5e1;
  border-radius: 7px;
  background: #fff;
  color: #475467;
  cursor: pointer;
  font-size: 12px;
}

.mode-tabs button.active {
  border-color: #2563eb;
  background: #eff6ff;
  color: #1d4ed8;
  font-weight: 700;
}

.download-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.download-actions button {
  padding: 7px 9px;
  border: 1px solid #cbd5e1;
  border-radius: 7px;
  background: #fff;
  color: #475467;
  cursor: pointer;
  font-size: 12px;
}

.download-actions button:disabled {
  cursor: wait;
  opacity: .6;
}

.visualization-state {
  display: grid;
  min-height: 250px;
  margin-top: 14px;
  place-items: center;
  border: 1px dashed #cbd5e1;
  border-radius: 9px;
  color: #667085;
}

.error-state {
  color: #b42318;
}

.classification-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
  padding: 9px 12px;
  border: 1px solid #fecdca;
  border-radius: 7px;
  background: #fff4f2;
  color: #b42318;
  font-size: 13px;
}

.classification-error span {
  flex: 1 1 16rem;
  min-width: 0;
  text-wrap: balance;
}

.classification-error button {
  flex-shrink: 0;
  padding: 5px 9px;
  border: 1px solid #fda29b;
  border-radius: 5px;
  background: #fff;
  color: #b42318;
  cursor: pointer;
  white-space: nowrap;
}

.classification-error button:disabled {
  opacity: .6;
  cursor: wait;
}

.legacy-state {
  color: #8a4b08;
  background: #fffaeb;
}

.visualization-body {
  display: grid;
  margin-top: 14px;
  grid-template-columns: minmax(0, 1.25fr) minmax(360px, .75fr);
  gap: 14px;
}

.map-frame {
  position: relative;
  min-height: 450px;
  overflow: hidden;
  border: 1px solid #dbe3ee;
  border-radius: 9px;
  background: #eef3f8;
}

.map-frame :deep(.base-ol-map) {
  min-height: 450px;
}

.map-note {
  position: absolute;
  top: 12px;
  left: 12px;
  right: 12px;
  width: fit-content;
  max-width: calc(100% - 24px);
  box-sizing: border-box;
  padding: 6px 9px;
  border-radius: 6px;
  background: rgba(255,255,255,.9);
  color: #667085;
  font-size: 12px;
}

.transition-sidebar {
  min-width: 0;
}

.summary-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.summary-grid > div {
  display: grid;
  padding: 9px 10px;
  border-radius: 8px;
  background: #eff6ff;
  color: #1e3a8a;
  grid-template-columns: 1fr auto;
}

.summary-grid span {
  grid-column: 1 / -1;
  color: #475467;
  font-size: 12px;
}

.summary-grid strong {
  margin-top: 4px;
  font-size: 18px;
}

.summary-grid small {
  align-self: end;
  margin: 0 0 2px 5px;
  color: #667085;
}

.summary-grid em {
  grid-column: 1 / -1;
  margin-top: 3px;
  color: #667085;
  font-size: 11px;
  font-style: normal;
}

.legend-heading,
.stats-heading {
  display: flex;
  margin-top: 14px;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
}

.legend-heading h4,
.stats-heading h4 {
  margin: 0;
  color: #344054;
  font-size: 14px;
}

.legend-heading span,
.stats-heading span {
  color: #667085;
  font-size: 12px;
}

.legend-list {
  max-height: 190px;
  margin: 7px 0 0;
  padding: 0 4px 0 0;
  overflow: auto;
  list-style: none;
}

.legend-list li {
  border-radius: 6px;
}

.legend-list li.selected {
  background: #dbeafe;
}

.legend-list button {
  display: flex;
  width: 100%;
  padding: 6px 7px;
  align-items: center;
  gap: 8px;
  border: 0;
  background: transparent;
  color: #344054;
  text-align: left;
  cursor: pointer;
}

.legend-swatch,
.table-color {
  display: inline-block;
  flex: 0 0 auto;
  width: 12px;
  height: 12px;
  border-radius: 3px;
}

.legend-label {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
}

.legend-count {
  color: #667085;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.legend-message {
  margin: 8px 0;
  color: #667085;
  font-size: 12px;
}

.download-error {
  margin: 10px 0 0;
  color: #b42318;
  font-size: 12px;
}

.stats-scroll {
  max-height: 210px;
  margin-top: 7px;
  overflow: auto;
}

table {
  width: 100%;
  border-spacing: 0;
  border-collapse: separate;
  border: 1px solid #e5eaf1;
  border-radius: 7px;
  font-size: 12px;
}

th,
td {
  padding: 7px 6px;
  border-right: 1px solid #e5eaf1;
  border-bottom: 1px solid #e5eaf1;
  text-align: right;
}

th:first-child,
td:first-child {
  text-align: left;
}

tr:last-child > * {
  border-bottom: 0;
}

tr > *:last-child {
  border-right: 0;
}

th {
  background: #f8fafc;
  color: #667085;
  font-weight: 700;
}

td {
  color: #344054;
  font-variant-numeric: tabular-nums;
}

tbody tr.selected td {
  background: #eff6ff;
  color: #1d4ed8;
  font-weight: 700;
}

.table-color {
  margin-right: 5px;
  vertical-align: -1px;
}

@media (max-width: 950px) {
  .visualization-heading {
    align-items: stretch;
    flex-direction: column;
  }

  .visualization-body {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 600px) {
  .visualization-panel {
    padding: 12px;
  }

  .summary-grid {
    grid-template-columns: 1fr;
  }

  .map-frame,
  .map-frame :deep(.base-ol-map) {
    min-height: 340px;
  }
}
</style>
