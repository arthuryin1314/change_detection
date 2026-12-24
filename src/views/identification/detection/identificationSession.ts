import { computed, ref, shallowRef, type ComputedRef, type Ref } from 'vue'
import type Map from 'ol/Map.js'
import ImageLayer from 'ol/layer/Image.js'
import type ImageStatic from 'ol/source/ImageStatic.js'
import ImageWMS from 'ol/source/ImageWMS.js'
import { unByKey } from 'ol/Observable.js'
import type { EventsKey } from 'ol/events.js'
import type { Coordinate } from 'ol/coordinate.js'
import type { ProductionCatalog, ProductionModel } from '@/types/model/productionCatalog'
import {
  buildClassificationRenderParams,
  classificationRenderError,
  createClassificationImageSource,
  type ClassificationRenderGrid,
} from '@/utils/map/classificationRender'
import { fitMapToBbox, parseWmsConfig, DEFAULT_CENTER, DEFAULT_ZOOM } from '@/utils/map/openlayers'
import { imageLayerLoadError } from '@/utils/map/imageLayerError'
import { getPublicErrorMessage, getRequestError } from '@/utils/http/apiError'
import type { ImagePage, ImageQuery, ImageRecord } from '@/types/image/catalog'
import type {
  CreateIdentificationResultPayload,
  IdentificationResultDetail,
  IdentificationResultReference,
  RenderIdentificationResultParams,
} from '@/types/identification/results'
import type { ModelRecord } from '@/types/model/catalog'

export type LegendName =
  | 'buildingStructure'
  | 'water'
  | 'planting'
  | 'forest'
  | 'road'

export type ImageBbox = [number, number, number, number]

export interface InferenceSize {
  width: number
  height: number
}

export interface IdentificationSessionApi {
  queryImages: (query: ImageQuery) => Promise<ImagePage>
  modelCatalog: () => ProductionCatalog
  createIdentificationResult: (
    payload: CreateIdentificationResultPayload,
  ) => Promise<IdentificationResultReference>
  getIdentificationResult: (resultId: string) => Promise<IdentificationResultDetail>
  renderIdentificationResult: (
    resultId: string,
    params: RenderIdentificationResultParams,
    signal?: AbortSignal,
  ) => Promise<Blob>
}

export interface IdentificationSessionRuntime {
  waitForPoll(): Promise<void>
  now?: () => number
  createObjectUrl(image: Blob): string
  revokeObjectUrl(url: string): void
}

type IdentificationStage = 'submitting' | 'queued' | 'processing' | 'reconnecting' | 'rendering'

export type IdentificationSessionState =
  | { kind: 'empty' }
  | { kind: 'model-selected'; model: ModelRecord }
  | { kind: 'image-selected'; image: ImageRecord; bbox: ImageBbox; inferenceSize: InferenceSize }
  | { kind: 'image-invalid'; image: ImageRecord; model: ModelRecord | null; reason: string }
  | {
      kind: 'ready'
      image: ImageRecord
      model: ModelRecord
      bbox: ImageBbox
      inferenceSize: InferenceSize
      failureDetail: string | null
    }
  | {
      kind: 'identifying'
      stage: IdentificationStage
      elapsedSeconds: number
      image: ImageRecord
      model: ModelRecord
      bbox: ImageBbox
      inferenceSize: InferenceSize
      requestSeq: number
    }
  | {
      kind: 'result'
      image: ImageRecord
      model: ModelRecord
      bbox: ImageBbox
      inferenceSize: InferenceSize
      resultId: string
      imageUrl: string | null
      renderGrid: ClassificationRenderGrid
      requestSeq: number
    }
  | { kind: 'destroyed' }

export interface IdentificationSessionView {
  images: ImageRecord[]
  models: ProductionModel[]
  selectedImageId: number | null
  selectedModelId: number | null
  canIdentify: boolean
  modelUnavailable: boolean
  checkedLegends: LegendName[]
  resultOpacity: number
  imageCenter: Coordinate
  imageZoom: number
  hasResult: boolean
  isIdentifying: boolean
  identificationStatus: string
  identificationFailure: string | null
  previewError: string | null
  renderError: string | null
  rendering: boolean
  canContinueQuery: boolean
}

export interface IdentificationSession {
  readonly state: Readonly<Ref<IdentificationSessionState>>
  readonly view: ComputedRef<IdentificationSessionView>
  loadImages(): Promise<boolean>
  attachMap(map: Map): void
  selectImage(imageId: number | null): void
  updateSelectedImage(image: ImageRecord | null): void
  selectModel(modelId: number | null): void
  setCheckedLegends(values: string[]): void
  setResultOpacity(value: number): void
  identify(): Promise<string | null>
  clearResult(): void
  retryPreview(): void
  retryRendering(): Promise<void>
  destroy(): void
}

const SEGMENT_CLASS_ID_MAP: Readonly<Record<LegendName, number>> = Object.freeze({
  water: 1,
  forest: 2,
  road: 3,
  planting: 4,
  buildingStructure: 5,
})
const LEGEND_NAMES: readonly LegendName[] = [
  'buildingStructure',
  'water',
  'planting',
  'forest',
  'road',
]
const SEGMENT_LONG_SIDE = 1024
const SEGMENT_MAX_SIZE = 4096
const RESULT_POLL_INTERVAL = 1000
const STATUS_RECONNECT_TIMEOUT = 120_000
const IDENTIFICATION_STAGE_LABELS: Record<IdentificationStage, string> = {
  submitting: '正在提交识别任务',
  queued: '正在排队，轮到后会自动开始',
  processing: '正在识别',
  reconnecting: '连接暂时中断，正在重新连接',
  rendering: '识别完成，正在加载结果',
}

export class IdentificationSessionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'IdentificationSessionError'
  }
}

export class IdentificationStatusUnavailableError extends IdentificationSessionError {
  constructor() {
    super('识别任务已提交，暂时查不到最新进度。请检查网络后点“继续查询”，无需重新提交。')
    this.name = 'IdentificationStatusUnavailableError'
  }
}

function normalizeImageBbox(image: ImageRecord): ImageBbox | null {
  const rawBbox = image.bbox
  if (rawBbox === null) return null

  const bbox = rawBbox.map(Number)
  if (bbox.length !== 4 || bbox.some(value => !Number.isFinite(value))) return null

  const [minX, minY, maxX, maxY] = bbox
  if (maxX <= minX || maxY <= minY) return null

  return [minX, minY, maxX, maxY]
}

function calculateInferenceSize(bbox: ImageBbox): InferenceSize {
  const bboxWidth = bbox[2] - bbox[0]
  const bboxHeight = bbox[3] - bbox[1]

  if (bboxWidth >= bboxHeight) {
    return {
      width: SEGMENT_LONG_SIDE,
      height: Math.min(
        SEGMENT_MAX_SIZE,
        Math.max(1, Math.round(SEGMENT_LONG_SIDE * bboxHeight / bboxWidth)),
      ),
    }
  }

  return {
    width: Math.min(
      SEGMENT_MAX_SIZE,
      Math.max(1, Math.round(SEGMENT_LONG_SIDE * bboxWidth / bboxHeight)),
    ),
    height: SEGMENT_LONG_SIDE,
  }
}

function isLegendName(value: string): value is LegendName {
  return LEGEND_NAMES.includes(value as LegendName)
}

function selectedClassIds(values: readonly LegendName[]): number[] {
  return values.map(name => SEGMENT_CLASS_ID_MAP[name])
}

function findImage(images: readonly ImageRecord[], imageId: number): ImageRecord {
  const image = images.find(item => item.id === imageId)
  if (image === undefined) {
    throw new IdentificationSessionError('列表里已找不到这张影像，请重新选择。')
  }
  return image
}

function findModel(models: readonly ModelRecord[], modelId: number): ModelRecord {
  const model = models.find(item => item.id === modelId)
  if (model === undefined) {
    throw new IdentificationSessionError('列表里已找不到这个模型，请重新选择。')
  }
  return model
}

export function createIdentificationSession(
  api: IdentificationSessionApi,
  runtime: IdentificationSessionRuntime = {
    waitForPoll: () => new Promise(resolve => setTimeout(resolve, RESULT_POLL_INTERVAL)),
    now: () => Date.now(),
    createObjectUrl: image => URL.createObjectURL(image),
    revokeObjectUrl: url => URL.revokeObjectURL(url),
  },
): IdentificationSession {
  const state = ref<IdentificationSessionState>({ kind: 'empty' })
  const images = ref<ImageRecord[]>([])
  const catalogSelection = shallowRef<ImageRecord | null>(null)
  const checkedLegendState = ref<LegendName[]>([...LEGEND_NAMES])
  const resultOpacity = shallowRef(0.7)
  const imageCenter = shallowRef<Coordinate>([...DEFAULT_CENTER])
  const imageZoom = shallowRef(DEFAULT_ZOOM)
  const resultLayer = shallowRef<ImageLayer<ImageStatic> | null>(null)
  const selectedImageLayer = shallowRef<ImageLayer<ImageWMS> | null>(null)
  const previewError = shallowRef<string | null>(null)
  const renderError = shallowRef<string | null>(null)
  const rendering = shallowRef(false)
  const pendingLookupId = shallowRef<string | null>(null)
  let renderController: AbortController | undefined
  let previewErrorKey: EventsKey | undefined
  let currentMap: Map | null = null
  let requestSeq = 0
  let imageRequestSeq = 0

  function currentTime(): number {
    return runtime.now === undefined ? Date.now() : runtime.now()
  }

  const selectedImageId = computed<number | null>(() => {
    const image = selectedImage()
    return image === null ? null : image.id
  })
  const selectedModelId = computed<number | null>(() => {
    const model = selectedModel()
    return model === null ? null : model.id
  })
  const selectedProductionModel = computed(() => api.modelCatalog().status === 'ready'
    ? api.modelCatalog().models.find(model => model.id === selectedModelId.value) : undefined)
  const hasResult = computed(() => state.value.kind === 'result')
  const isIdentifying = computed(() => state.value.kind === 'identifying')
  const identificationStatus = computed(() => {
    const current = state.value
    if (current.kind !== 'identifying') return ''
    return `${IDENTIFICATION_STAGE_LABELS[current.stage]}，已等待 ${current.elapsedSeconds} 秒`
  })
  const view = computed<IdentificationSessionView>(() => ({
    images: images.value,
    models: api.modelCatalog().models,
    selectedImageId: selectedImageId.value,
    selectedModelId: selectedModelId.value,
    canIdentify: selectedImageId.value !== null && selectedProductionModel.value !== undefined && !isIdentifying.value,
    modelUnavailable: api.modelCatalog().status === 'ready' && selectedModelId.value !== null && selectedProductionModel.value === undefined,
    checkedLegends: checkedLegendState.value,
    resultOpacity: resultOpacity.value,
    imageCenter: imageCenter.value,
    imageZoom: imageZoom.value,
    hasResult: hasResult.value,
    isIdentifying: isIdentifying.value,
    identificationStatus: identificationStatus.value,
    identificationFailure: state.value.kind === 'ready' ? state.value.failureDetail : null,
    previewError: previewError.value,
    renderError: renderError.value,
    rendering: rendering.value,
    canContinueQuery: pendingLookupId.value !== null,
  }))

  function ensureActive(): void {
    if (state.value.kind === 'destroyed') {
      throw new IdentificationSessionError('识别会话已销毁')
    }
  }

  function selectedImage(): ImageRecord | null {
    return catalogSelection.value
  }

  function selectedModel(): ModelRecord | null {
    const current = state.value
    return 'model' in current ? current.model : null
  }

  function setSelection(image: ImageRecord | null, model: ModelRecord | null): void {
    const replacePreview = sourceReplaced.value
      || image?.id !== catalogSelection.value?.id
      || image?.layer_name !== catalogSelection.value?.layer_name
    catalogSelection.value = image
    if (replacePreview) {
      removeSelectedImageLayer()
      if (image !== null) addImagePreviewLayer(image)
    }
    if (image === null) {
      state.value = model === null
        ? { kind: 'empty' }
        : { kind: 'model-selected', model }
      return
    }

    const imageBbox = normalizeImageBbox(image)
    if (imageBbox === null) {
      state.value = {
        kind: 'image-invalid',
        image,
        model,
        reason: '无法在地图上定位这张影像。请核对原影像的坐标系和范围，或换一张影像。',
      }
      return
    }

    const size = calculateInferenceSize(imageBbox)
    state.value = model === null
      ? { kind: 'image-selected', image, bbox: imageBbox, inferenceSize: size }
      : { kind: 'ready', image, model, bbox: imageBbox, inferenceSize: size, failureDetail: null }
  }

  function removeSelectedImageLayer(): void {
    if (previewErrorKey !== undefined) unByKey(previewErrorKey)
    previewErrorKey = undefined
    previewError.value = null
    const layer = selectedImageLayer.value
    if (layer === null) return
    if (currentMap !== null) currentMap.removeLayer(layer)
    selectedImageLayer.value = null
  }

  function removeResultLayer(): void {
    const layer = resultLayer.value
    if (layer === null) return
    if (currentMap !== null) currentMap.removeLayer(layer)
    resultLayer.value = null
  }

  function releaseResultImage(): void {
    const current = state.value
    const imageUrl = current.kind === 'result' ? current.imageUrl : null
    removeResultLayer()
    if (imageUrl !== null) runtime.revokeObjectUrl(imageUrl)
  }

  function invalidate(): void {
    requestSeq += 1
    renderController?.abort()
    renderController = undefined
    rendering.value = false
    renderError.value = null
    pendingLookupId.value = null
  }

  async function renderSavedClassification(
    resultId: string,
    grid: ClassificationRenderGrid,
    size: InferenceSize,
    classes: number[],
  ): Promise<string | null> {
    if (classes.length === 0) return null
    const controller = new AbortController()
    renderController = controller
    rendering.value = true
    try {
      const blob = await api.renderIdentificationResult(
        resultId, buildClassificationRenderParams(grid, size, classes), controller.signal,
      )
      return controller.signal.aborted ? null : runtime.createObjectUrl(blob)
    } catch (cause) {
      if (!controller.signal.aborted) {
        const message = classificationRenderError(cause, '分类图')
        if (message !== null) renderError.value = message
      }
      return null
    } finally {
      if (renderController === controller) {
        renderController = undefined
        rendering.value = false
      }
    }
  }

  async function retryRendering(): Promise<void> {
    const current = state.value
    if (current.kind !== 'result' || rendering.value || renderError.value === null) return
    const imageUrl = await renderSavedClassification(
      current.resultId, current.renderGrid, current.inferenceSize, selectedClassIds(checkedLegendState.value),
    )
    if (imageUrl === null) return
    if (requestSeq !== current.requestSeq) {
      runtime.revokeObjectUrl(imageUrl)
      return
    }
    renderError.value = null
    state.value = { ...current, imageUrl }
    addResultLayer(imageUrl, current.renderGrid)
  }

  function addImagePreviewLayer(image: ImageRecord): void {
    if (currentMap === null) return
    const wmsConfig = parseWmsConfig(image)
    if (wmsConfig !== null) {
      const source = new ImageWMS({
        url: wmsConfig.serviceUrl,
        params: { ...wmsConfig.params },
        serverType: 'geoserver',
        crossOrigin: 'anonymous',
        ratio: 1,
      })
      const layer = new ImageLayer<ImageWMS>({ source, opacity: 0.9 })
      selectedImageLayer.value = layer
      previewErrorKey = source.on('imageloaderror', () => {
        if (selectedImageLayer.value === layer && previewError.value === null) {
          previewError.value = imageLayerLoadError('重试原图')
        }
      })
      currentMap.addLayer(layer)
    }

    const currentBbox = normalizeImageBbox(image)
    if (currentBbox === null) return
    fitMapToBbox(currentMap, currentBbox, {
      padding: [40, 40, 40, 40],
      duration: 500,
      maxZoom: 11,
      callback: isFinished => {
        if (!isFinished || currentMap === null) return
        const view = currentMap.getView()
        const center = view.getCenter()
        if (center !== undefined) imageCenter.value = center
        const zoom = view.getZoom()
        if (zoom !== undefined) imageZoom.value = zoom
      },
    })
  }

  function retryPreview(): void {
    const image = selectedImage()
    if (image === null || sourceReplaced.value) return
    removeSelectedImageLayer()
    addImagePreviewLayer(image)
  }

  function addResultLayer(imageUrl: string, grid: ClassificationRenderGrid): void {
    if (currentMap === null) return
    const layer = new ImageLayer<ImageStatic>({
      source: createClassificationImageSource(imageUrl, grid),
      opacity: resultOpacity.value,
      zIndex: 10,
    })
    resultLayer.value = layer
    currentMap.addLayer(layer)
  }

  function attachMap(map: Map): void {
    ensureActive()
    if (currentMap !== null) {
      removeResultLayer()
      removeSelectedImageLayer()
    }
    currentMap = map

    const current = state.value
    const image = selectedImage()
    if (image !== null && !sourceReplaced.value) addImagePreviewLayer(image)
    if (current.kind === 'result' && current.imageUrl !== null) {
      addResultLayer(current.imageUrl, current.renderGrid)
    }
  }

  async function loadImages(): Promise<boolean> {
    ensureActive()
    const sequence = ++imageRequestSeq
    const imagePage = await api.queryImages({ page: 1, pageSize: 100 })
    if (state.value.kind === 'destroyed' || sequence !== imageRequestSeq) return false
    images.value = imagePage.items
    return true
  }

  function selectImage(imageId: number | null): void {
    ensureActive()
    const image = imageId === null ? null : findImage(images.value, imageId)
    const model = selectedModel()
    invalidate()
    releaseResultImage()
    setSelection(image, model)
  }

  // 已提交任务的结果属于提交时的影像，不能叠在替换后的底图上。
  const sourceReplaced = computed(() => {
    const current = state.value
    return (current.kind === 'identifying' || current.kind === 'result')
      && current.image.layer_name !== catalogSelection.value?.layer_name
  })

  function updateSelectedImage(image: ImageRecord | null): void {
    ensureActive()
    const kind = state.value.kind
    if (kind === 'identifying' || kind === 'result') {
      catalogSelection.value = image
      if (sourceReplaced.value) removeSelectedImageLayer()
    } else {
      const previous = catalogSelection.value
      if (pendingLookupId.value !== null && (image?.id !== previous?.id || image?.layer_name !== previous?.layer_name)) {
        invalidate()
      }
      setSelection(image, selectedModel())
    }
  }

  function selectModel(modelId: number | null): void {
    ensureActive()
    const model = modelId === null ? null : findModel(api.modelCatalog().models, modelId)
    const image = selectedImage()
    invalidate()
    releaseResultImage()

    if (model === null) {
      setSelection(image, null)
      return
    }

    setSelection(image, model)
  }

  function setCheckedLegends(values: string[]): void {
    ensureActive()
    const nextValues = values.filter(isLegendName)
    const previousValues = checkedLegendState.value
    if (
      nextValues.length === previousValues.length
      && nextValues.every((value, index) => value === previousValues[index])
    ) return

    invalidate()
    releaseResultImage()
    checkedLegendState.value = nextValues
    setSelection(selectedImage(), selectedModel())
  }

  function setResultOpacity(value: number): void {
    ensureActive()
    resultOpacity.value = value
    const layer = resultLayer.value
    if (layer !== null) layer.setOpacity(value)
  }

  async function identify(): Promise<string | null> {
    ensureActive()
    const current = state.value
    if (current.kind === 'empty' || current.kind === 'model-selected') {
      throw new IdentificationSessionError('请先选择影像再进行地物识别')
    }
    if (current.kind === 'image-invalid') {
      throw new IdentificationSessionError(current.reason)
    }
    if (current.kind === 'image-selected') {
      throw new IdentificationSessionError('请先选择模型再进行地物识别')
    }
    if (current.kind === 'identifying') {
      throw new IdentificationSessionError('地物识别正在进行')
    }
    if (current.kind !== 'ready' && current.kind !== 'result') {
      throw new IdentificationSessionError('请先选择影像和模型再进行地物识别')
    }

    const image = selectedImage()
    if (image === null) throw new IdentificationSessionError('请先选择影像再进行地物识别')
    const productionModel = selectedProductionModel.value
    if (productionModel === undefined) throw new IdentificationSessionError('这个模型暂时不可用，请等列表更新后再选，或换一个模型。')
    const model = productionModel
    const imageBbox = normalizeImageBbox(image)
    if (imageBbox === null) throw new IdentificationSessionError('无法在地图上定位这张影像。请核对原影像的坐标系和范围，或换一张影像。')
    const size = calculateInferenceSize(imageBbox)
    let failureDetail = current.kind === 'ready' ? current.failureDetail : null
    const previousLookup = pendingLookupId.value
    invalidate()
    const currentRequestSeq = requestSeq
    releaseResultImage()
    if (sourceReplaced.value) addImagePreviewLayer(image)
    const startedAt = currentTime()
    const setWaitingStage = (stage: IdentificationStage): void => {
      state.value = {
        kind: 'identifying',
        stage,
        elapsedSeconds: Math.floor((currentTime() - startedAt) / 1000),
        image,
        model,
        bbox: imageBbox,
        inferenceSize: size,
        requestSeq: currentRequestSeq,
      }
    }
    setWaitingStage(previousLookup === null ? 'submitting' : 'processing')

    const renderGrid: ClassificationRenderGrid = { crs: 'EPSG:4326', bounds: imageBbox }
    const classes = selectedClassIds(checkedLegendState.value)

    const payload: CreateIdentificationResultPayload = {
      image_id: image.id,
      model_id: model.id,
    }

    try {
      const resultId = previousLookup ?? (await api.createIdentificationResult(payload)).result_id
      if (currentRequestSeq !== requestSeq) return null
      failureDetail = null

      let result: IdentificationResultDetail
      let statusDeadline = currentTime() + STATUS_RECONNECT_TIMEOUT
      while (true) {
        if (currentRequestSeq !== requestSeq) return null
        try {
          result = await api.getIdentificationResult(resultId)
        } catch (error) {
          if (currentRequestSeq !== requestSeq) return null
          const failure = getRequestError(error)
          if (failure.data?.error_code === 'RESOURCE_BUSY' && failure.data.status === 'SUCCEEDED') {
            pendingLookupId.value = resultId
            failureDetail = '识别结果已保存，分类图暂时打不开。请稍后点“继续查询”。'
            throw new IdentificationSessionError(failureDetail)
          }
          if (failure.kind === 'server') {
            pendingLookupId.value = resultId
            failureDetail = `${failure.message.replace(/[。！]$/, '')}。识别任务已提交，暂时查不到最新进度。稍后可点“继续查询”，无需重新提交。`
            throw new IdentificationSessionError(failureDetail)
          }
          if (failure.kind === 'cancelled' || failure.notified) pendingLookupId.value = resultId
          if (!['network', 'timeout', 'gateway', 'invalid-response'].includes(failure.kind)) throw error
          if (currentTime() >= statusDeadline) {
            pendingLookupId.value = resultId
            const unavailable = new IdentificationStatusUnavailableError()
            failureDetail = unavailable.message
            throw unavailable
          }
          setWaitingStage('reconnecting')
          await runtime.waitForPoll()
          continue
        }
        if (currentRequestSeq !== requestSeq) return null
        // Healthy processing has no time limit; only consecutive query failures time out.
        statusDeadline = currentTime() + STATUS_RECONNECT_TIMEOUT
        if (result.status === 'FAILED') {
          failureDetail = getPublicErrorMessage(result.failure_detail) ?? '地物识别失败，系统未提供具体原因。请联系开发人员。'
          throw new IdentificationSessionError(failureDetail)
        }
        if (result.status === 'SUCCEEDED') break
        setWaitingStage(result.task_status === 'QUEUED' ? 'queued' : 'processing')
        await runtime.waitForPoll()
      }
      if (currentRequestSeq !== requestSeq) return null

      let imageUrl: string | null = null
      if (classes.length > 0) {
        setWaitingStage('rendering')
        imageUrl = await renderSavedClassification(resultId, renderGrid, size, classes)
        if (currentRequestSeq !== requestSeq) {
          if (imageUrl !== null) runtime.revokeObjectUrl(imageUrl)
          return null
        }
      }

      state.value = {
        kind: 'result',
        image,
        model,
        bbox: imageBbox,
        inferenceSize: size,
        resultId,
        imageUrl,
        renderGrid,
        requestSeq: currentRequestSeq,
      }
      if (imageUrl !== null) addResultLayer(imageUrl, renderGrid)
      return resultId
    } catch (error) {
      if (currentRequestSeq !== requestSeq) return null
      if (state.value.kind === 'result') releaseResultImage()
      setSelection(selectedImage(), model)
      if (state.value.kind === 'ready') state.value = { ...state.value, failureDetail }
      throw error
    }
  }

  function clearResult(): void {
    ensureActive()
    invalidate()
    releaseResultImage()
    setSelection(selectedImage(), selectedModel())
  }

  function destroy(): void {
    if (state.value.kind === 'destroyed') return
    invalidate()
    releaseResultImage()
    removeSelectedImageLayer()
    currentMap = null
    state.value = { kind: 'destroyed' }
    catalogSelection.value = null
    images.value = []
  }

  return {
    state,
    view,
    loadImages,
    attachMap,
    selectImage,
    updateSelectedImage,
    selectModel,
    setCheckedLegends,
    setResultOpacity,
    identify,
    clearResult,
    retryPreview,
    retryRendering,
    destroy,
  }
}
