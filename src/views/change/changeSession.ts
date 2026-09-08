import { computed, ref, shallowRef, type ComputedRef, type ShallowRef } from 'vue'
import { isAxiosError } from 'axios'
import type { ImageRecord } from '@/types/image'
import type {
  IdentificationAreaSummary,
  IdentificationClassDefinition,
  IdentificationResultDetail,
  IdentificationResultResolution,
} from '@/types/identificationResult'
import type { ModelListData, ModelListParams, ModelRecord } from '@/types/model'
import type { AreaUnit } from '@/utils/areaUnits'

export type ChangePeriod = 'before' | 'after'

type Selection = {
  image: ImageRecord
  modelId: number
}

type MatchedResult = Selection & {
  resultId: string
  identitySha256: string
  classes: IdentificationClassDefinition[]
}

export type ChangePeriodState =
  | { kind: 'empty' }
  | ({ kind: 'resolving' } & Selection)
  | ({ kind: 'missing' } & Selection)
  | ({ kind: 'processing' } & Selection)
  | ({ kind: 'failed'; reason: string } & Selection)
  | ({ kind: 'unavailable'; reason: string } & Selection)
  | ({ kind: 'calculating' } & MatchedResult)
  | ({ kind: 'area-failed'; reason: string } & MatchedResult)
  | ({ kind: 'ready'; classAreaM2: number[] } & MatchedResult)

export interface ChangeSessionApi {
  getModelList(params: ModelListParams): Promise<ModelListData>
  resolveIdentificationResult(
    imageId: number,
    modelId: number,
  ): Promise<IdentificationResultResolution>
  calculateIdentificationResultAreas(
    resultId: string,
    identitySha256: string,
  ): Promise<IdentificationAreaSummary>
}

export interface ChangeSessionView {
  models: ModelRecord[]
  selectedModelId: number | null
  beforeImage: ImageRecord | null
  afterImage: ImageRecord | null
  unit: AreaUnit
  isLoadingModels: boolean
  before: ChangePeriodState
  after: ChangePeriodState
}

export interface ChangeSession {
  readonly view: ComputedRef<ChangeSessionView>
  loadModels(): Promise<void>
  selectModel(modelId: number | null): Promise<void>
  selectImage(period: ChangePeriod, image: ImageRecord | null): Promise<void>
  refresh(period: ChangePeriod): Promise<void>
  retryAreas(period: ChangePeriod): Promise<void>
  setUnit(unit: AreaUnit): void
  destroy(): void
}

type PeriodSlot = {
  image: ShallowRef<ImageRecord | null>
  state: ShallowRef<ChangePeriodState>
  revision: number
}

function createSlot(): PeriodSlot {
  return {
    image: shallowRef<ImageRecord | null>(null),
    state: shallowRef<ChangePeriodState>({ kind: 'empty' }),
    revision: 0,
  }
}

interface ApiErrorPayload {
  message?: string
  detail?: string | Array<{ msg?: string }>
}

function errorMessage(error: unknown, fallback: string): string {
  if (isAxiosError<ApiErrorPayload>(error)) {
    const data = error.response?.data
    if (typeof data?.message === 'string') return data.message
    if (typeof data?.detail === 'string') return data.detail
    if (Array.isArray(data?.detail) && typeof data.detail[0]?.msg === 'string') {
      return data.detail[0].msg
    }
  }
  return error instanceof Error && error.message ? error.message : fallback
}

function validAreaValues(values: number[] | null): values is number[] {
  return values !== null
    && values.length === 6
    && values.every(value => Number.isFinite(value) && value >= 0)
}

function validClassDefinitions(values: IdentificationClassDefinition[]): boolean {
  return values.length === 6 && values.every((item, index) => item.id === index)
}

export function createChangeSession(api: ChangeSessionApi): ChangeSession {
  const models = ref<ModelRecord[]>([])
  const selectedModelId = shallowRef<number | null>(null)
  const unit = shallowRef<AreaUnit>('ha')
  const isLoadingModels = shallowRef(false)
  const slots: Record<ChangePeriod, PeriodSlot> = {
    before: createSlot(),
    after: createSlot(),
  }
  let destroyed = false

  const view = computed<ChangeSessionView>(() => ({
    models: models.value,
    selectedModelId: selectedModelId.value,
    beforeImage: slots.before.image.value,
    afterImage: slots.after.image.value,
    unit: unit.value,
    isLoadingModels: isLoadingModels.value,
    before: slots.before.state.value,
    after: slots.after.state.value,
  }))

  function current(period: ChangePeriod, revision: number, selection: Selection): boolean {
    const slot = slots[period]
    return !destroyed
      && slot.revision === revision
      && slot.image.value !== null
      && slot.image.value.id === selection.image.id
      && selectedModelId.value === selection.modelId
  }

  function setState(period: ChangePeriod, state: ChangePeriodState): void {
    slots[period].state.value = state
  }

  function matchedResult(
    selection: Selection,
    result: IdentificationResultDetail,
  ): MatchedResult | null {
    if (
      result.source_image_id !== selection.image.id
      || result.source_model_id !== selection.modelId
      || !validClassDefinitions(result.classes)
    ) return null
    return {
      ...selection,
      resultId: result.result_id,
      identitySha256: result.identity_sha256,
      classes: result.classes,
    }
  }

  async function calculateAreas(
    period: ChangePeriod,
    revision: number,
    matched: MatchedResult,
  ): Promise<void> {
    setState(period, { kind: 'calculating', ...matched })
    try {
      const summary = await api.calculateIdentificationResultAreas(
        matched.resultId,
        matched.identitySha256,
      )
      if (!current(period, revision, matched)) return
      if (
        summary.result_id !== matched.resultId
        || summary.identity_sha256 !== matched.identitySha256
        || !validAreaValues(summary.class_area_m2)
      ) {
        setState(period, {
          kind: 'area-failed',
          ...matched,
          reason: '面积统计结果与当前识别结果不一致',
        })
        return
      }
      setState(period, { kind: 'ready', ...matched, classAreaM2: summary.class_area_m2 })
    } catch (error) {
      if (!current(period, revision, matched)) return
      setState(period, {
        kind: 'area-failed',
        ...matched,
        reason: errorMessage(error, '面积统计失败'),
      })
    }
  }

  async function acceptResolution(
    period: ChangePeriod,
    revision: number,
    selection: Selection,
    resolution: IdentificationResultResolution,
  ): Promise<void> {
    if (!current(period, revision, selection)) return
    if (resolution.status === 'MISSING') {
      setState(period, { kind: 'missing', ...selection })
      return
    }
    if (resolution.status === 'PROCESSING') {
      setState(period, { kind: 'processing', ...selection })
      return
    }
    if (resolution.status === 'FAILED') {
      setState(period, {
        kind: 'failed',
        ...selection,
        reason: resolution.failure_detail || '识别结果生成失败',
      })
      return
    }
    if (resolution.status === 'UNAVAILABLE') {
      setState(period, {
        kind: 'unavailable',
        ...selection,
        reason: '识别结果文件不可用',
      })
      return
    }

    const matched = matchedResult(selection, resolution.result)
    if (matched === null) {
      setState(period, {
        kind: 'unavailable',
        ...selection,
        reason: '返回结果与当前影像或模型不一致',
      })
      return
    }
    if (resolution.result.area_status === 'SUCCEEDED') {
      if (!validAreaValues(resolution.result.class_area_m2)) {
        setState(period, {
          kind: 'area-failed',
          ...matched,
          reason: '已保存的面积统计无效',
        })
        return
      }
      setState(period, {
        kind: 'ready',
        ...matched,
        classAreaM2: resolution.result.class_area_m2,
      })
      return
    }
    if (resolution.result.area_status === 'FAILED') {
      setState(period, {
        kind: 'area-failed',
        ...matched,
        reason: resolution.result.area_failure_detail || '面积统计失败',
      })
      return
    }
    await calculateAreas(period, revision, matched)
  }

  async function resolvePeriod(period: ChangePeriod): Promise<void> {
    const slot = slots[period]
    const image = slot.image.value
    const modelId = selectedModelId.value
    if (image === null || modelId === null) {
      setState(period, { kind: 'empty' })
      return
    }
    const revision = slot.revision
    const selection = { image, modelId }
    setState(period, { kind: 'resolving', ...selection })
    try {
      const resolution = await api.resolveIdentificationResult(image.id, modelId)
      await acceptResolution(period, revision, selection, resolution)
    } catch (error) {
      if (!current(period, revision, selection)) return
      setState(period, {
        kind: 'failed',
        ...selection,
        reason: errorMessage(error, '查询识别结果失败'),
      })
    }
  }

  async function loadModels(): Promise<void> {
    isLoadingModels.value = true
    try {
      const response = await api.getModelList({
        page: 1,
        pageSize: 100,
        modelType: 'semantic_segmentation',
        framework: 'PyTorch',
      })
      if (destroyed) return
      models.value = response.items.filter(model => (
        model.model_type === 'semantic_segmentation' && model.framework === 'PyTorch'
      ))
    } finally {
      if (!destroyed) isLoadingModels.value = false
    }
  }

  async function selectModel(modelId: number | null): Promise<void> {
    if (modelId !== null && !models.value.some(model => model.id === modelId)) {
      throw new Error('所选模型不在当前目录中')
    }
    selectedModelId.value = modelId
    for (const slot of Object.values(slots)) {
      slot.revision += 1
      slot.state.value = { kind: 'empty' }
    }
    if (modelId !== null) await Promise.all([resolvePeriod('before'), resolvePeriod('after')])
  }

  async function selectImage(period: ChangePeriod, image: ImageRecord | null): Promise<void> {
    const slot = slots[period]
    slot.revision += 1
    slot.image.value = image
    slot.state.value = { kind: 'empty' }
    if (image !== null && selectedModelId.value !== null) await resolvePeriod(period)
  }

  async function refresh(period: ChangePeriod): Promise<void> {
    slots[period].revision += 1
    await resolvePeriod(period)
  }

  async function retryAreas(period: ChangePeriod): Promise<void> {
    const slot = slots[period]
    if (slot.state.value.kind !== 'area-failed') return
    const matched = {
      image: slot.state.value.image,
      modelId: slot.state.value.modelId,
      resultId: slot.state.value.resultId,
      identitySha256: slot.state.value.identitySha256,
      classes: slot.state.value.classes,
    }
    slot.revision += 1
    await calculateAreas(period, slot.revision, matched)
  }

  function setUnit(nextUnit: AreaUnit): void {
    unit.value = nextUnit
  }

  function destroy(): void {
    if (destroyed) return
    destroyed = true
    for (const slot of Object.values(slots)) {
      slot.revision += 1
      slot.image.value = null
      slot.state.value = { kind: 'empty' }
    }
  }

  return {
    view,
    loadModels,
    selectModel,
    selectImage,
    refresh,
    retryAreas,
    setUnit,
    destroy,
  }
}
