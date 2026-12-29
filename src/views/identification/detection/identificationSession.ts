import { computed, ref, shallowRef, type ComputedRef, type Ref } from 'vue'
import type Map from 'ol/Map.js'
import { unByKey } from 'ol/Observable.js'
import type { EventsKey } from 'ol/events.js'
import type { Coordinate } from 'ol/coordinate.js'
import type { ProductionCatalog, ProductionModel } from '@/types/model/productionCatalog'
import { useClassificationDisplay } from '@/composables/identification/useClassificationDisplay'
import { createImageMapViewport, imageMapUnavailable } from '@/composables/image/imageMapLayer'
import type { getImageMap } from '@/api/image/catalog'
import type { ClassificationRenderGrid } from '@/utils/map/classificationRender'
import type { LegendName } from '@/utils/identification/classificationLegend'
import { fitMapToBbox, DEFAULT_CENTER, DEFAULT_ZOOM } from '@/utils/map/openlayers'
import { imageLayerLoadError } from '@/utils/map/imageLayerError'
import { getPublicErrorMessage, getRequestError } from '@/utils/http/apiError'
import { imageSelectionInvalidation, sameImageContent } from '@/utils/image/selection'
import type { ImagePage, ImageQuery, ImageRecord } from '@/types/image/catalog'
import type {
  CreateIdentificationResultPayload,
  IdentificationResultDetail,
  IdentificationResultReference,
  RenderIdentificationResultParams,
} from '@/types/identification/results'
import type { ModelRecord } from '@/types/model/catalog'
import type { InferenceWaitReason } from '@/types/result/inferenceProgress'
import { INFERENCE_QUEUE_LABEL, inferenceWaitLabel } from '@/utils/result/inferenceProgress'

export type ImageBbox = [number, number, number, number]

export interface InferenceSize {
  width: number
  height: number
}

export interface IdentificationSessionApi {
  getImageMap: typeof getImageMap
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
type SelectedModel = Pick<ModelRecord, 'id'>
type OriginalIdentification = { resultId: string; image: ImageRecord; modelId: number }

export type IdentificationSessionState =
  | { kind: 'empty' }
  | { kind: 'model-selected'; model: SelectedModel }
  | { kind: 'image-selected'; image: ImageRecord; bbox: ImageBbox; inferenceSize: InferenceSize }
  | { kind: 'image-invalid'; image: ImageRecord; model: SelectedModel | null; reason: string }
  | {
      kind: 'ready'
      image: ImageRecord
      model: SelectedModel
      bbox: ImageBbox
      inferenceSize: InferenceSize
      failureDetail: string | null
    }
  | {
      kind: 'identifying'
      stage: IdentificationStage
      waitReason?: InferenceWaitReason | null
      elapsedSeconds: number
      image: ImageRecord
      model: SelectedModel
      bbox: ImageBbox
      inferenceSize: InferenceSize
      requestSeq: number
    }
  | {
      kind: 'result'
      image: ImageRecord
      model: SelectedModel
      bbox: ImageBbox
      inferenceSize: InferenceSize
      resultId: string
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
  canRetryPreview: boolean
  renderError: string | null
  rendering: boolean
  showingPrevious: boolean
  canContinueQuery: boolean
}

export interface IdentificationSession {
  readonly state: Readonly<Ref<IdentificationSessionState>>
  readonly view: ComputedRef<IdentificationSessionView>
  loadImages(): Promise<boolean>
  attachMap(map: Map): void
  selectImage(imageId: number | null): void
  updateSelectedImage(image: ImageRecord | null, replaced?: boolean): string | null
  selectModel(modelId: number | null): void
  setCheckedLegends(values: string[]): void
  setResultOpacity(value: number): void
  identify(): Promise<string | null>
  resume(original: OriginalIdentification): Promise<string | null>
  clearResult(): void
  retryPreview(): void
  retryRendering(): Promise<void>
  destroy(): void
}

const SEGMENT_LONG_SIDE = 1024
const SEGMENT_MAX_SIZE = 4096
const RESULT_POLL_INTERVAL = 1000
const STATUS_RECONNECT_TIMEOUT = 120_000
const IDENTIFICATION_STAGE_LABELS: Record<IdentificationStage, string> = {
  submitting: '正在提交识别任务',
  queued: INFERENCE_QUEUE_LABEL,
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
  const display = useClassificationDisplay(api.renderIdentificationResult, 0.7, runtime)
  const imageCenter = shallowRef<Coordinate>([...DEFAULT_CENTER])
  const imageZoom = shallowRef(DEFAULT_ZOOM)
  const selectedImageLayer = shallowRef<ReturnType<typeof createImageMapViewport>>(null)
  const previewError = shallowRef<string | null>(null)
  const pendingLookupId = shallowRef<string | null>(null)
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
    const label = inferenceWaitLabel(current.waitReason) ?? IDENTIFICATION_STAGE_LABELS[current.stage]
    return `${label}，已等待 ${current.elapsedSeconds} 秒`
  })
  const view = computed<IdentificationSessionView>(() => ({
    images: images.value,
    models: api.modelCatalog().models,
    selectedImageId: selectedImageId.value,
    selectedModelId: selectedModelId.value,
    canIdentify: selectedImageId.value !== null && selectedProductionModel.value !== undefined && !isIdentifying.value,
    modelUnavailable: api.modelCatalog().status === 'ready' && selectedModelId.value !== null && selectedProductionModel.value === undefined,
    checkedLegends: display.view.value.checkedLegends,
    resultOpacity: display.view.value.opacity,
    imageCenter: imageCenter.value,
    imageZoom: imageZoom.value,
    hasResult: hasResult.value,
    isIdentifying: isIdentifying.value,
    identificationStatus: identificationStatus.value,
    identificationFailure: state.value.kind === 'ready' ? state.value.failureDetail : null,
    previewError: previewError.value,
    canRetryPreview: selectedImageLayer.value !== null,
    renderError: display.view.value.error,
    rendering: display.view.value.rendering,
    showingPrevious: display.view.value.showingPrevious,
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

  function selectedModel(): SelectedModel | null {
    const current = state.value
    return 'model' in current ? current.model : null
  }

  function setSelection(image: ImageRecord | null, model: SelectedModel | null): void {
    setImagePreview(image)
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
    if (currentMap !== null) currentMap.removeLayer(layer.layer)
    layer.dispose()
    selectedImageLayer.value = null
  }

  function invalidate(): void {
    requestSeq += 1
    display.clear()
    pendingLookupId.value = null
  }

  function setImagePreview(image: ImageRecord | null): void {
    const previous = catalogSelection.value
    const changedContent = !sameImageContent(previous, image)
    catalogSelection.value = image
    if (changedContent || previous?.layer_name !== image?.layer_name) {
      if (changedContent) currentMap?.getView().cancelAnimations()
      removeSelectedImageLayer()
      if (image !== null) addImagePreviewLayer(image, changedContent)
    }
  }

  function addImagePreviewLayer(image: ImageRecord, shouldFit = true): void {
    const map = currentMap
    if (map === null) return
    const layer = createImageMapViewport(image, api.getImageMap)
    if (layer !== null) {
      selectedImageLayer.value = layer
      previewErrorKey = layer.source.on('imageloaderror', () => {
        if (layer.source.getState() === 'error') {
          removeSelectedImageLayer()
          previewError.value = imageMapUnavailable
        } else if (previewError.value === null) {
          previewError.value = imageLayerLoadError('重试原图')
        }
      })
      map.addLayer(layer.layer)
    } else {
      previewError.value = '这张影像暂未提供地图图层，仍可使用原图进行识别。'
    }

    if (!shouldFit) return
    const currentBbox = normalizeImageBbox(image)
    if (currentBbox === null) return
    fitMapToBbox(map, currentBbox, {
      padding: [40, 40, 40, 40],
      duration: 500,
      maxZoom: 11,
      callback: isFinished => {
        if (!isFinished || currentMap !== map || !sameImageContent(catalogSelection.value, image)) return
        const view = map.getView()
        const center = view.getCenter()
        if (center !== undefined) imageCenter.value = center
        const zoom = view.getZoom()
        if (zoom !== undefined) imageZoom.value = zoom
      },
    })
  }

  function retryPreview(): void {
    const image = selectedImage()
    if (image === null || selectedImageLayer.value === null) return
    removeSelectedImageLayer()
    addImagePreviewLayer(image, false)
  }

  function attachMap(map: Map): void {
    ensureActive()
    if (currentMap !== null) removeSelectedImageLayer()
    currentMap = map

    const image = selectedImage()
    if (image !== null) addImagePreviewLayer(image)
    display.attachMap(map)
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
    setSelection(image, model)
    if (image === null) previewError.value = null
  }

  function updateSelectedImage(image: ImageRecord | null, replaced = false): string | null {
    ensureActive()
    const previous = catalogSelection.value
    let reason: string | null = null
    if (previous !== null) {
      reason = image === null
        ? replaced ? `“${previous.image_name}”的原图已替换，请重新选择。` : `“${previous.image_name}”已删除，请重新选择影像。`
        : imageSelectionInvalidation(previous, image, replaced)
    }
    const updated = reason === null ? image : null
    const kind = state.value.kind
    if (kind === 'identifying' || kind === 'result') {
      setImagePreview(updated)
    } else {
      if (pendingLookupId.value !== null && !sameImageContent(previous, updated)) {
        invalidate()
      }
      setSelection(updated, selectedModel())
    }
    if (reason !== null) previewError.value = reason
    return reason
  }

  function selectModel(modelId: number | null): void {
    ensureActive()
    const model = modelId === null ? null : findModel(api.modelCatalog().models, modelId)
    const image = selectedImage()
    invalidate()

    if (model === null) {
      setSelection(image, null)
      return
    }

    setSelection(image, model)
  }

  function setCheckedLegends(values: string[]): void {
    ensureActive()
    display.setCheckedLegends(values)
  }

  function setResultOpacity(value: number): void {
    ensureActive()
    display.setOpacity(value)
  }

  async function identify(original?: OriginalIdentification): Promise<string | null> {
    ensureActive()
    if (original !== undefined) {
      if (state.value.kind === 'result' && state.value.resultId === original.resultId) return original.resultId
      if (!images.value.some(image => image.id === original.image.id)) images.value = [...images.value, original.image]
      setSelection(original.image, { id: original.modelId })
    }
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
    const previousLookup = original?.resultId ?? pendingLookupId.value
    const model = previousLookup === null ? selectedProductionModel.value : current.model
    if (model === undefined) throw new IdentificationSessionError('这个模型暂时不可用，请等列表更新后再选，或换一个模型。')
    const imageBbox = normalizeImageBbox(image)
    if (imageBbox === null) throw new IdentificationSessionError('无法在地图上定位这张影像。请核对原影像的坐标系和范围，或换一张影像。')
    const size = calculateInferenceSize(imageBbox)
    let failureDetail = current.kind === 'ready' ? current.failureDetail : null
    invalidate()
    const currentRequestSeq = requestSeq
    const startedAt = currentTime()
    const setWaitingStage = (stage: IdentificationStage, waitReason?: InferenceWaitReason | null): void => {
      state.value = {
        kind: 'identifying',
        stage,
        waitReason,
        elapsedSeconds: Math.floor((currentTime() - startedAt) / 1000),
        image,
        model,
        bbox: imageBbox,
        inferenceSize: size,
        requestSeq: currentRequestSeq,
      }
    }
    const showProcessing = (result: IdentificationResultReference): void => {
      setWaitingStage(result.task_status === 'QUEUED' ? 'queued' : 'processing', result.wait_reason)
    }
    setWaitingStage(previousLookup === null ? 'submitting' : 'processing')

    const renderGrid: ClassificationRenderGrid = { crs: 'EPSG:4326', bounds: imageBbox }

    const payload: CreateIdentificationResultPayload = {
      image_id: image.id,
      model_id: model.id,
    }

    try {
      let resultId = previousLookup
      if (resultId === null) {
        const created = await api.createIdentificationResult(payload)
        if (currentRequestSeq !== requestSeq) return null
        resultId = created.result_id
        if (created.status === 'PROCESSING') showProcessing(created)
      }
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
        showProcessing(result)
        await runtime.waitForPoll()
      }
      if (currentRequestSeq !== requestSeq) return null

      if (display.view.value.checkedLegends.length > 0) setWaitingStage('rendering')
      await display.show({ resultId, grid: renderGrid, size })
      if (currentRequestSeq !== requestSeq) return null

      state.value = {
        kind: 'result',
        image,
        model,
        bbox: imageBbox,
        inferenceSize: size,
        resultId,
        renderGrid,
        requestSeq: currentRequestSeq,
      }
      return resultId
    } catch (error) {
      if (currentRequestSeq !== requestSeq) return null
      setSelection(selectedImage(), model)
      if (state.value.kind === 'ready') state.value = { ...state.value, failureDetail }
      throw error
    }
  }

  function clearResult(): void {
    ensureActive()
    invalidate()
    setSelection(selectedImage(), selectedModel())
  }

  function destroy(): void {
    if (state.value.kind === 'destroyed') return
    invalidate()
    display.attachMap(null)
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
    resume: identify,
    clearResult,
    retryPreview,
    retryRendering: display.retry,
    destroy,
  }
}
