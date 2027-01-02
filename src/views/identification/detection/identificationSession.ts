import { computed, ref, shallowRef, type ComputedRef, type Ref } from 'vue'
import type OlMap from 'ol/Map.js'
import { unByKey } from 'ol/Observable.js'
import type { EventsKey } from 'ol/events.js'
import type { Coordinate } from 'ol/coordinate.js'
import type { ProductionCatalog, ProductionModel } from '@/types/model/productionCatalog'
import { useClassificationDisplay } from '@/composables/identification/useClassificationDisplay'
import { createImageMapViewport, imageMapUnavailable } from '@/composables/image/imageMapLayer'
import { imageMapChanged, imageMapPublishing, preserveTerminalImageMap } from '@/utils/image/mapPublication'
import type { getImageDetails, getImageMap } from '@/api/image/catalog'
import type { ClassificationRenderGrid } from '@/utils/map/classificationRender'
import type { LegendName } from '@/utils/identification/classificationLegend'
import { fitMapToBbox, DEFAULT_CENTER, DEFAULT_ZOOM } from '@/utils/map/openlayers'
import { imageLayerLoadError } from '@/utils/map/imageLayerError'
import { getPublicErrorMessage, getRequestError } from '@/utils/http/apiError'
import { createRequestId } from '@/utils/http/requestId'
import { imageSelectionInvalidation, sameImageContent } from '@/utils/image/selection'
import type { ImagePage, ImageQuery, ImageRecord } from '@/types/image/catalog'
import type {
  CreateIdentificationResultPayload,
  IdentificationResultDetail,
  IdentificationResultReference,
  RenderIdentificationResultParams,
  RetryIdentificationResultPayload,
} from '@/types/identification/results'
import type { InferenceWaitReason } from '@/types/result/inferenceProgress'
import { INFERENCE_QUEUE_LABEL } from '@/utils/result/inferenceProgress'
import {
  confirmIdentificationSubmission, identificationPayload, identificationSubmissionStorage,
  type IdentificationRetry, type IdentificationSelection, type IdentificationSubmission, type ResubmissionCheck,
} from './identificationSubmission'
import {
  followIdentificationProgress, identificationLookupPaused, identificationProgress, type IdentificationLookup,
} from './identificationProgress'

export type ImageBbox = [number, number, number, number]

export interface InferenceSize {
  width: number
  height: number
}

export interface IdentificationSessionApi {
  getImageMap: typeof getImageMap
  getImageDetails: typeof getImageDetails
  queryImages: (query: ImageQuery) => Promise<ImagePage>
  modelCatalog: () => ProductionCatalog
  createIdentificationResult: (
    payload: CreateIdentificationResultPayload,
  ) => Promise<IdentificationResultReference>
  getIdentificationResult: (resultId: string, signal?: AbortSignal) => Promise<IdentificationResultDetail>
  getIdentificationRequest: (requestId: string, signal?: AbortSignal) => Promise<IdentificationResultDetail>
  retryIdentificationResult: (
    resultId: string, payload: RetryIdentificationResultPayload
  ) => Promise<IdentificationResultReference>
  renderIdentificationResult: (
    resultId: string,
    params: RenderIdentificationResultParams,
    signal?: AbortSignal,
  ) => Promise<Blob>
}

export interface IdentificationSessionRuntime {
  waitForPoll(delay?: number): Promise<void>
  now?: () => number
  createObjectUrl(image: Blob): string
  revokeObjectUrl(url: string): void
}

type IdentificationStage = 'submitting' | 'confirming' | 'queued' | 'processing' | 'reconnecting' | 'rendering'
type SelectedModel = IdentificationSelection
type OriginalIdentification = { resultId: string; image: ImageRecord; modelId: number; detail?: IdentificationResultDetail }

export interface IdentificationTaskView {
  processing: boolean
  taskId: number | null
  attemptNo: number | null
  canCancel: boolean
  canStop: boolean
  endedByUser: boolean
  actualModel: string | null
  originallySelectedVersion: string | null
  pendingVersion: string | null
  progress: IdentificationSubmission['progress']
  needsQuery: boolean
  failed: boolean
  canRetry: boolean
  retryReason: string | null
  currentVersion: string | null
  canCreate: boolean
  inputReason: string | null
  canRefresh: boolean
}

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
      statusMessage?: string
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
  selectedImage: ImageRecord | null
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
  previewLoading: boolean
  canRetryPreview: boolean
  renderError: string | null
  rendering: boolean
  showingPrevious: boolean
  canContinueQuery: boolean
  submissionUnconfirmed: boolean
  task: IdentificationTaskView
}

export interface IdentificationSession {
  readonly state: Readonly<Ref<IdentificationSessionState>>
  readonly view: ComputedRef<IdentificationSessionView>
  loadImages(): Promise<boolean>
  attachMap(map: OlMap): void
  selectImage(imageId: number | null, verifiedImage?: ImageRecord): void
  updateSelectedImage(image: ImageRecord | null, replaced?: boolean, unavailableReason?: string): string | null
  selectModel(modelId: number | null): void
  setCheckedLegends(values: string[]): void
  setResultOpacity(value: number): void
  identify(): Promise<string | null>
  resume(original: OriginalIdentification): Promise<string | null>
  restore(): Promise<string | null>
  queryNow(): void
  refreshOriginal(): Promise<string | null>
  hasSavedSubmission(): boolean
  retryOriginal(): Promise<string | null>
  createWithCurrentVersion(): Promise<string | null>
  reset(): void
  loadSaved(target: IdentificationLookup, signal: AbortSignal): Promise<OriginalIdentification | null>
  clearResult(): void
  retryPreview(): void
  retryRendering(): Promise<void>
  destroy(): void
}

const SEGMENT_LONG_SIDE = 1024
const SEGMENT_MAX_SIZE = 4096
const RESULT_POLL_INTERVAL = 1000
const RECEIPT_QUERY_DELAY = 4000
const IDENTIFICATION_STAGE_LABELS: Record<IdentificationStage, string> = {
  submitting: '正在提交识别任务',
  confirming: '正在确认原提交是否已受理',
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
    super(identificationLookupPaused)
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

function findModel(models: readonly ProductionModel[], modelId: number): ProductionModel {
  const model = models.find(item => item.id === modelId)
  if (model === undefined) {
    throw new IdentificationSessionError('列表里已找不到这个模型，请重新选择。')
  }
  return model
}

export function createIdentificationSession(
  api: IdentificationSessionApi,
  runtime: IdentificationSessionRuntime = {
    waitForPoll: (delay = RESULT_POLL_INTERVAL) => new Promise(resolve => setTimeout(resolve, delay)),
    now: () => Date.now(),
    createObjectUrl: image => URL.createObjectURL(image),
    revokeObjectUrl: url => URL.revokeObjectURL(url),
  },
  storage = identificationSubmissionStorage,
): IdentificationSession {
  const state = ref<IdentificationSessionState>({ kind: 'empty' })
  const images = ref<ImageRecord[]>([])
  const catalogSelection = shallowRef<ImageRecord | null>(null)
  const display = useClassificationDisplay(api.renderIdentificationResult, 0.7, runtime)
  const imageCenter = shallowRef<Coordinate>([...DEFAULT_CENTER])
  const imageZoom = shallowRef(DEFAULT_ZOOM)
  const selectedImageLayer = shallowRef<ReturnType<typeof createImageMapViewport>>(null)
  const previewError = shallowRef<string | null>(null)
  const previewLoading = shallowRef(false)
  const pendingLookup = shallowRef<IdentificationLookup | null>(null)
  const pendingSubmission = shallowRef<IdentificationSubmission | null>(null)
  const latestResult = shallowRef<IdentificationResultReference | null>(null)
  const latestProgress = shallowRef<IdentificationSubmission['progress']>()
  const sourceFailure = shallowRef<string | null>(null)
  const trackedSubmission = shallowRef<IdentificationSubmission | null>(null)
  let previewEvents: EventsKey[] = []
  let currentMap: OlMap | null = null
  let requestSeq = 0
  let imageRequestSeq = 0
  let wakeQuery: (() => void) | undefined

  function waitForQuery(delay?: number): Promise<void> {
    let wake: () => void
    const manual = new Promise<void>(resolve => { wake = resolve; wakeQuery = resolve })
    return Promise.race([runtime.waitForPoll(delay), manual]).finally(() => {
      if (wakeQuery === wake) wakeQuery = undefined
    })
  }

  function waitForReceipt(signal: AbortSignal): Promise<void> {
    return new Promise(resolve => {
      const timeout = setTimeout(finish, RECEIPT_QUERY_DELAY)
      wakeQuery = finish
      signal.addEventListener('abort', finish, { once: true })
      function finish() {
        clearTimeout(timeout)
        if (wakeQuery === finish) wakeQuery = undefined
        resolve()
      }
    })
  }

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
  const newTaskModel = computed<SelectedModel | null>(() => {
    const current = latestResult.value?.current_model
    if (current !== undefined) {
      return current?.status === 'CURRENT' && current.id !== null && current.version_id !== null && current.version !== null
        ? { id: current.id, name: current.name ?? undefined, versionId: current.version_id, version: current.version }
        : null
    }
    const production = selectedProductionModel.value
    return production === undefined ? null
      : { id: production.id, name: production.model_name, versionId: production.version.id, version: production.version.version }
  })
  const hasResult = computed(() => state.value.kind === 'result')
  const isIdentifying = computed(() => state.value.kind === 'identifying')
  const needsQuery = computed(() => pendingLookup.value !== null || pendingSubmission.value !== null)
  const taskView = computed<IdentificationTaskView>(() => {
    const result = latestResult.value
    const failed = result?.status === 'FAILED' && result.task_id != null
    const endedByUser = result?.status === 'CANCELLED' || result?.status === 'STOPPED'
    const inputReason = result?.input_unavailable_reason ?? (catalogSelection.value === null
      ? '原影像已不可用，请重新选择影像。' : null)
    const busy = isIdentifying.value || needsQuery.value
    return {
      processing: result?.status === 'PROCESSING' || result?.status === 'STOPPING',
      taskId: result?.task_id ?? null,
      attemptNo: result?.current_attempt_no ?? null,
      canCancel: result?.can_cancel === true,
      canStop: result?.can_stop === true,
      endedByUser,
      actualModel: latestProgress.value?.actualModel ?? null,
      originallySelectedVersion: latestProgress.value?.selectedVersion ?? null,
      pendingVersion: state.value.kind === 'identifying' || pendingSubmission.value !== null
        ? selectedModel()?.version ?? null : null,
      progress: latestProgress.value,
      needsQuery: needsQuery.value || state.value.kind === 'identifying'
        && ['submitting', 'confirming', 'reconnecting'].includes(state.value.stage),
      failed,
      canRetry: failed && result.retryable === true && result.attempt_no != null && inputReason === null && !busy,
      retryReason: result?.retry_unavailable_reason ?? null,
      currentVersion: newTaskModel.value?.version ?? null,
      canCreate: (failed || endedByUser) && newTaskModel.value !== null && inputReason === null && !busy,
      inputReason: failed || endedByUser ? inputReason : null,
      canRefresh: failed && catalogSelection.value !== null && !busy,
    }
  })
  const identificationStatus = computed(() => {
    const current = state.value
    if (current.kind !== 'identifying') return ''
    if (latestResult.value?.status === 'STOPPING' && latestProgress.value !== undefined) return latestProgress.value.label
    const label = current.statusMessage ?? (current.stage === 'processing' || current.stage === 'queued'
      ? latestProgress.value?.label ?? IDENTIFICATION_STAGE_LABELS[current.stage]
      : IDENTIFICATION_STAGE_LABELS[current.stage])
    return `${label}，已等待 ${current.elapsedSeconds} 秒`
  })
  const view = computed<IdentificationSessionView>(() => ({
    images: catalogSelection.value !== null && !images.value.some(image => image.id === catalogSelection.value?.id)
      ? [catalogSelection.value, ...images.value] : images.value,
    models: api.modelCatalog().models,
    selectedImage: catalogSelection.value,
    selectedImageId: selectedImageId.value,
    selectedModelId: selectedModelId.value,
    canIdentify: !isIdentifying.value && (needsQuery.value
      || selectedImageId.value !== null && selectedProductionModel.value !== undefined),
    modelUnavailable: api.modelCatalog().status === 'ready' && selectedModelId.value !== null && selectedProductionModel.value === undefined,
    checkedLegends: display.view.value.checkedLegends,
    resultOpacity: display.view.value.opacity,
    imageCenter: imageCenter.value,
    imageZoom: imageZoom.value,
    hasResult: hasResult.value,
    isIdentifying: isIdentifying.value,
    identificationStatus: identificationStatus.value,
    identificationFailure: state.value.kind === 'ready' ? state.value.failureDetail : sourceFailure.value,
    previewError: previewError.value,
    previewLoading: previewLoading.value,
    canRetryPreview: selectedImageLayer.value !== null,
    renderError: display.view.value.error,
    rendering: display.view.value.rendering,
    showingPrevious: display.view.value.showingPrevious,
    canContinueQuery: needsQuery.value,
    submissionUnconfirmed: state.value.kind === 'identifying'
      && (state.value.stage === 'submitting' || state.value.stage === 'confirming')
      || pendingSubmission.value !== null && pendingSubmission.value.resultId === undefined,
    task: taskView.value,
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
    unByKey(previewEvents)
    previewEvents = []
    previewError.value = null
    previewLoading.value = false
    const layer = selectedImageLayer.value
    if (layer === null) return
    if (currentMap !== null) currentMap.removeLayer(layer.layer)
    layer.dispose()
    selectedImageLayer.value = null
  }

  function invalidate(): void {
    requestSeq += 1
    wakeQuery?.()
    display.clear()
    pendingLookup.value = null
    pendingSubmission.value = null
  }

  function clearTrackedTask(): void {
    latestResult.value = null
    latestProgress.value = undefined
    trackedSubmission.value = null
    sourceFailure.value = null
  }

  function setImagePreview(image: ImageRecord | null): void {
    const previous = catalogSelection.value
    const changedContent = !sameImageContent(previous, image)
    catalogSelection.value = image
    if (changedContent || imageMapChanged(previous, image)) {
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
      previewLoading.value = true
      previewEvents = [
        layer.source.on('imageloadend', () => {
          previewLoading.value = false
          previewError.value = null
        }),
        layer.source.on('imageloaderror', () => {
          previewLoading.value = false
          if (layer.source.getState() === 'error') {
            removeSelectedImageLayer()
            previewError.value = imageMapUnavailable
          } else if (previewError.value === null) {
            previewError.value = imageLayerLoadError('重试原图')
          }
        }),
      ]
      map.addLayer(layer.layer)
    } else if (imageMapPublishing(image)) {
      previewLoading.value = true
    } else {
      previewError.value = `${image.map_error || '这张影像暂未提供地图图层。'} 原图仍可用于识别。`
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

  function attachMap(map: OlMap): void {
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
    const previous = new Map(images.value.map(image => [image.id, image]))
    const selected = catalogSelection.value
    if (selected !== null) previous.set(selected.id, selected)
    images.value = imagePage.items.map(image => preserveTerminalImageMap(previous.get(image.id) ?? null, image))
    return true
  }

  function selectImage(imageId: number | null, verifiedImage?: ImageRecord): void {
    ensureActive()
    const image = imageId === null ? null : verifiedImage ?? findImage(images.value, imageId)
    if (verifiedImage !== undefined) {
      images.value = images.value.map(item => item.id === verifiedImage.id ? verifiedImage : item)
    }
    const model = selectedModel()
    invalidate()
    clearTrackedTask()
    storage().remove()
    setSelection(image, model)
    if (image === null) previewError.value = null
  }

  function updateSelectedImage(image: ImageRecord | null, replaced = false, unavailableReason?: string): string | null {
    ensureActive()
    const previous = catalogSelection.value
    let reason: string | null = null
    if (previous !== null) {
      reason = image === null
        ? unavailableReason ?? (replaced ? `“${previous.image_name}”的原图已替换，请重新选择。` : `“${previous.image_name}”已删除，请重新选择影像。`)
        : imageSelectionInvalidation(previous, image, replaced)
    }
    const updated = reason === null && image !== null ? preserveTerminalImageMap(previous, image) : null
    if (updated !== null) images.value = images.value.map(item => item.id === updated.id ? updated : item)
    const current = state.value
    const sameContent = sameImageContent(previous, updated)
    if (updated !== null && sameContent && 'image' in current && sameImageContent(current.image, updated)) {
      setImagePreview(updated)
      state.value = { ...current, image: updated }
    } else if (current.kind === 'identifying' || current.kind === 'result') {
      setImagePreview(updated)
    } else {
      if (pendingLookup.value !== null && !sameContent) {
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
    clearTrackedTask()
    storage().remove()

    if (model === null) {
      setSelection(image, null)
      return
    }

    setSelection(image, { id: model.id, name: model.model_name, versionId: model.version.id, version: model.version.version })
  }

  function setCheckedLegends(values: string[]): void {
    ensureActive()
    display.setCheckedLegends(values)
  }

  function setResultOpacity(value: number): void {
    ensureActive()
    display.setOpacity(value)
  }

  async function run({
    original, restored, retryOf, freshModel, query,
  }: {
    original?: OriginalIdentification
    restored?: IdentificationSubmission
    retryOf?: IdentificationRetry
    freshModel?: SelectedModel
    query?: IdentificationLookup
  } = {}): Promise<string | null> {
    ensureActive()
    if (original !== undefined) {
      if (state.value.kind === 'result' && state.value.resultId === original.resultId) return original.resultId
      const model = original.detail?.model
      setSelection(original.image, {
        id: original.modelId,
        name: model?.name ?? undefined,
        versionId: model?.version_id ?? undefined,
        version: model?.version ?? undefined,
      })
    }
    if (restored !== undefined) {
      setSelection(restored.image, restored.model)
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
    const previousLookup: IdentificationLookup | null = original === undefined ? query ?? pendingLookup.value : {
      resultId: original.resultId,
      requestId: original.detail?.request_id ?? undefined,
      taskId: original.detail?.task_id ?? undefined,
    }
    const pending = restored ?? pendingSubmission.value ?? (previousLookup === null ? null : trackedSubmission.value)
    if (pending === null && previousLookup === null && retryOf === undefined && freshModel === undefined
      && selectedProductionModel.value === undefined) {
      throw new IdentificationSessionError('这个模型暂时不可用，请等列表更新后再选，或换一个模型。')
    }
    const model = freshModel ?? current.model
    const imageBbox = normalizeImageBbox(image)
    if (imageBbox === null) throw new IdentificationSessionError('无法在地图上定位这张影像。请核对原影像的坐标系和范围，或换一张影像。')
    const size = calculateInferenceSize(imageBbox)
    let failureDetail = current.kind === 'ready' ? current.failureDetail : null
    const previousProgress = latestProgress.value
    const previousFailure = latestResult.value
    const previousSubmission = trackedSubmission.value
    if (previousLookup === null && pending === null && retryOf === undefined) {
      clearTrackedTask()
      failureDetail = null
    }
    if (restored !== undefined) latestProgress.value = restored.progress
    invalidate()
    sourceFailure.value = null
    const currentRequestSeq = requestSeq
    const startedAt = currentTime()
    const setWaitingStage = (stage: IdentificationStage, waitReason?: InferenceWaitReason | null, statusMessage?: string): void => {
      state.value = {
        kind: 'identifying',
        stage,
        waitReason,
        statusMessage,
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

    const snapshot = storage()
    let submission = pending ?? (original?.detail?.request_id == null
      ? null : { requestId: original.detail.request_id, image, model })
    let savedProgress = pending?.progress
    function recordResult(result: IdentificationResultReference, resultFailure?: string | null): void {
      latestResult.value = result
      const next = identificationProgress(result, resultFailure)
      latestProgress.value = next
      if (submission === null) return
      if (savedProgress?.label !== next.label || savedProgress.updatedAt !== next.updatedAt
        || savedProgress.actualModel !== next.actualModel || savedProgress.selectedVersion !== next.selectedVersion
        || savedProgress.failureReason !== next.failureReason || submission.resultId !== result.result_id) {
        savedProgress = next
        submission = { ...submission, resultId: result.result_id, progress: next }
        snapshot.write(submission)
      }
      trackedSubmission.value = submission
    }

    try {
      let lookup = previousLookup
      let receiptLookup: Promise<IdentificationResultDetail> | undefined
      if (lookup === null) {
        const sendFirst = submission === null
        const originalSubmission = submission ?? { requestId: createRequestId(), image, model, retryOf, progress: latestProgress.value }
        submission = originalSubmission
        const confirmed = await confirmIdentificationSubmission(originalSubmission, sendFirst, {
          send: input => input.retryOf === undefined
            ? api.createIdentificationResult(identificationPayload(input))
            : api.retryIdentificationResult(input.retryOf.resultId, {
              request_id: input.requestId, task_id: input.retryOf.taskId, attempt_no: input.retryOf.attemptNo,
            }),
          lookup: requestId => {
            setWaitingStage(originalSubmission.resultId === undefined ? 'confirming' : 'reconnecting')
            receiptLookup = api.getIdentificationRequest(requestId).catch(error => {
              receiptLookup = undefined
              throw error
            })
            return receiptLookup
          },
          checkInputs: checkResubmissionInputs,
          save: input => { submission = input; snapshot.write(input) },
          active: () => currentRequestSeq === requestSeq,
          reconnect: waitForQuery,
          waitForReceipt,
          now: currentTime,
        })
        if (currentRequestSeq !== requestSeq || confirmed.kind === 'abandoned') return null
        if (confirmed.kind !== 'found') {
          failureDetail = confirmed.reason
          if (confirmed.kind === 'paused') pendingSubmission.value = submission
          else {
            if (previousSubmission === null || previousSubmission.requestId === originalSubmission.requestId) snapshot.remove()
            else snapshot.write(previousSubmission)
            if (originalSubmission.retryOf !== undefined && previousFailure?.status === 'FAILED'
              && confirmed.code !== 'IDENTIFICATION_REQUEST_DELETED') {
              latestResult.value = { ...previousFailure, retryable: false, retry_unavailable_reason: confirmed.reason }
              failureDetail = latestProgress.value?.failureReason ?? getPublicErrorMessage(previousFailure.failure?.message) ?? failureDetail
            } else if (freshModel !== undefined && previousFailure?.status === 'FAILED') {
              latestResult.value = previousFailure
              latestProgress.value = previousProgress
              trackedSubmission.value = previousSubmission
            }
          }
          throw new IdentificationSessionError(failureDetail)
        }
        const created = confirmed.result
        if (originalSubmission.retryOf !== undefined && created.task_id !== originalSubmission.retryOf.taskId) {
          pendingSubmission.value = submission
          failureDetail = '查到的尝试与原识别任务不符，请点“继续查询”核对。'
          throw new IdentificationSessionError(failureDetail)
        }
        lookup = {
          resultId: created.result_id,
          requestId: created.request_id ?? undefined,
          taskId: created.task_id ?? undefined,
        }
        recordResult(created)
        showProcessing(created)
      }
      failureDetail = null

      const outcome = await followIdentificationProgress(lookup, original?.detail, { image, modelId: model.id }, {
        getResult: async target => {
          // Continue with the same read if confirmation already started one.
          const checkedReceipt = receiptLookup
          receiptLookup = undefined
          if (checkedReceipt !== undefined) {
            const accepted = latestResult.value
            try {
              const checked = await checkedReceipt
              if (currentRequestSeq !== requestSeq || checked === accepted || accepted?.updated_at == null
                || checked.updated_at == null) return checked
              const elapsed = Date.parse(checked.updated_at) - Date.parse(accepted.updated_at)
              // Queue position can change without changing the timestamp.
              if (elapsed > 0 || elapsed === 0 && JSON.stringify(checked) === JSON.stringify(accepted)) return checked
            } catch (error) {
              const { data } = getRequestError(error)
              if (currentRequestSeq !== requestSeq || data?.request_id !== target.requestId
                || data?.error_code !== 'IDENTIFICATION_REQUEST_UNKNOWN' && data?.error_code !== 'IDENTIFICATION_REQUEST_NOT_ACCEPTED') throw error
            }
            // Read again if the earlier query is stale or conflicts with the confirmed receipt.
          }
          return target.requestId === undefined
            ? api.getIdentificationResult(target.resultId) : api.getIdentificationRequest(target.requestId)
        },
        watchResult: result => {
          recordResult(result, result.failure_detail)
          if (result.status === 'PROCESSING' || result.status === 'STOPPING') showProcessing(result)
        },
        active: () => currentRequestSeq === requestSeq,
        reconnect: reason => setWaitingStage('reconnecting', undefined, reason),
        wait: waitForQuery,
        now: currentTime,
      })
      if (currentRequestSeq !== requestSeq || outcome.kind === 'abandoned') return null
      if (outcome.kind === 'ended-by-user') {
        setSelection(selectedImage(), model)
        return null
      }
      if (outcome.kind !== 'succeeded') {
        if (outcome.kind === 'paused') {
          pendingLookup.value = outcome.lookup
          failureDetail = outcome.reason || null
          if (outcome.cause !== undefined) throw outcome.cause
          if (outcome.reason === identificationLookupPaused) throw new IdentificationStatusUnavailableError()
        } else {
          failureDetail = outcome.reason
          if (outcome.kind === 'mismatch' || outcome.kind === 'deleted') {
            snapshot.remove()
            clearTrackedTask()
          }
        }
        throw new IdentificationSessionError(outcome.reason)
      }
      const resultId = outcome.resultId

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

  async function checkResubmissionInputs(submission: IdentificationSubmission): Promise<ResubmissionCheck> {
    const { image } = submission
    try {
      const currentImage = await api.getImageDetails(image.id, undefined, { silentError: true })
      if (image.content_version == null || !sameImageContent(image, currentImage)) {
        return { kind: 'rejected', reason: '原提交未受理，原图版本已变化或无法核对。请重新选择影像后发起识别。' }
      }
    } catch (error) {
      const failure = getRequestError(error, '原提交未受理，暂时无法核对原图。请稍后继续查询。')
      return { kind: failure.status === 404 || failure.status === 403 ? 'rejected' : 'paused', reason: failure.message }
    }
    return null
  }

  async function loadSaved(target: IdentificationLookup, signal: AbortSignal): Promise<OriginalIdentification | null> {
    const { resultId, requestId, taskId } = target
    const saved = requestId === undefined ? await api.getIdentificationResult(resultId, signal)
      : await api.getIdentificationRequest(requestId, signal)
    if (signal.aborted) return null
    if (saved.result_id !== resultId || requestId !== undefined && taskId !== undefined && saved.task_id !== taskId) {
      throw new IdentificationSessionError('查到的识别记录与原任务不符，请在任务中心核对。')
    }
    const imageId = saved.source_image_id ?? saved.source?.image.id
    const modelId = saved.source_model_id
    if (imageId == null || modelId == null) throw new IdentificationSessionError('原影像或原模型资料不足，请在任务详情核对记录。')
    try {
      if (!saved.image_content_sha256) throw new IdentificationSessionError('原任务未记录影像版本，暂时无法核对原影像。')
      const image = await api.getImageDetails(imageId, saved.image_content_sha256, { signal, silentError: true })
      return signal.aborted ? null : {
        resultId, image: { ...image, content_version: saved.image_content_version ?? image.content_version },
        modelId, detail: saved,
      }
    } catch (error) {
      if (!signal.aborted) {
        latestResult.value = saved
        latestProgress.value = identificationProgress(saved, saved.failure_detail)
        sourceFailure.value = latestProgress.value.failureReason ?? null
      }
      throw error
    }
  }

  function clearResult(): void {
    ensureActive()
    invalidate()
    clearTrackedTask()
    storage().remove()
    setSelection(selectedImage(), selectedModel())
  }

  function reset(): void {
    ensureActive()
    invalidate()
    clearTrackedTask()
    setSelection(null, null)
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
    identify: () => run({ restored: pendingSubmission.value ?? undefined }),
    resume: original => run({ original }),
    restore: async () => {
      const saved = storage().read()
      return saved === null ? null : run({ restored: saved })
    },
    hasSavedSubmission: () => storage().read() !== null,
    queryNow: () => wakeQuery?.(),
    refreshOriginal: () => {
      const result = latestResult.value
      if (!taskView.value.canRefresh || result === null) return Promise.resolve(null)
      return run({ query: {
        resultId: result.result_id, requestId: result.request_id ?? undefined, taskId: result.task_id ?? undefined,
      } })
    },
    retryOriginal: () => {
      const result = latestResult.value
      if (!taskView.value.canRetry || result?.task_id == null || result.attempt_no == null) return Promise.resolve(null)
      return run({ retryOf: {
        resultId: result.result_id, taskId: result.task_id, attemptNo: result.attempt_no,
      } })
    },
    createWithCurrentVersion: () => {
      const model = newTaskModel.value
      if (!taskView.value.canCreate || model === null) return Promise.resolve(null)
      return run({ freshModel: model })
    },
    reset,
    loadSaved,
    clearResult,
    retryPreview,
    retryRendering: display.retry,
    destroy,
  }
}
