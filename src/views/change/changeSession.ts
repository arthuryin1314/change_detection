import { isAxiosError } from 'axios'
import { computed, ref, shallowRef, type ComputedRef, type ShallowRef } from 'vue'
import type {
  ChangeResultDetail,
  ChangeResultErrorData,
  ChangeResultReference,
  CreateChangeResultPayload,
} from '@/types/changeResult'
import type { ImageRecord } from '@/types/image'
import type {
  IdentificationAreaSummary,
  IdentificationClassDefinition,
  IdentificationResultDetail,
  IdentificationResultResolution,
} from '@/types/identificationResult'
import type { ModelListData, ModelListParams, ModelRecord } from '@/types/model'
import type { AreaUnit } from '@/utils/areaUnits'
import { getApiErrorMessage } from '@/utils/apiError'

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
  | ({ kind: 'busy'; reason: string } & Selection)
  | ({ kind: 'unavailable'; reason: string } & Selection)
  | ({ kind: 'calculating' } & MatchedResult)
  | ({ kind: 'area-failed'; reason: string } & MatchedResult)
  | ({ kind: 'ready'; classAreaM2: number[] } & MatchedResult)

export type ChangeMatrixState =
  | { kind: 'idle' }
  | { kind: 'calculating'; requestId: string }
  | { kind: 'confirming'; requestId: string; reason: string }
  | {
    kind: 'failed'
    requestId: string
    reason: string
    errorCode: string | null
    periods: ChangeResultErrorData['periods']
  }
  | { kind: 'ready'; requestId: string; result: ChangeResultDetail }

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
  createChangeResult(
    payload: CreateChangeResultPayload,
  ): Promise<ChangeResultDetail | ChangeResultReference>
  getChangeResult(
    requestId: string,
  ): Promise<ChangeResultDetail | ChangeResultReference>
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
  change: ChangeMatrixState
  canDetectChange: boolean
}

export interface ChangeSession {
  readonly view: ComputedRef<ChangeSessionView>
  loadModels(): Promise<void>
  selectModel(modelId: number | null): Promise<void>
  selectImage(period: ChangePeriod, image: ImageRecord | null): Promise<void>
  refresh(period: ChangePeriod): Promise<void>
  retryAreas(period: ChangePeriod): Promise<void>
  detectChange(): Promise<void>
  refreshChange(): Promise<void>
  setUnit(unit: AreaUnit): void
  destroy(): void
}

type PeriodSlot = {
  image: ShallowRef<ImageRecord | null>
  state: ShallowRef<ChangePeriodState>
  confirmed: MatchedResult | null
  revision: number
}

type ChangeInputs = {
  modelId: number
  before: MatchedResult
  after: MatchedResult
}

type PendingChange = {
  inputs: ChangeInputs
  result: ChangeResultDetail
}

function createSlot(): PeriodSlot {
  return {
    image: shallowRef<ImageRecord | null>(null),
    state: shallowRef<ChangePeriodState>({ kind: 'empty' }),
    confirmed: null,
    revision: 0,
  }
}

function validAreaValues(values: number[] | null): values is number[] {
  return values !== null
    && values.length === 6
    && values.every(value => Number.isFinite(value) && value >= 0)
}

function validClassDefinitions(values: IdentificationClassDefinition[]): boolean {
  return values.length === 6 && values.every((item, index) => item.id === index)
}

function sameInputs(left: ChangeInputs, right: ChangeInputs): boolean {
  return left.modelId === right.modelId
    && left.before.image.id === right.before.image.id
    && left.before.resultId === right.before.resultId
    && left.before.identitySha256 === right.before.identitySha256
    && left.after.image.id === right.after.image.id
    && left.after.resultId === right.after.resultId
    && left.after.identitySha256 === right.after.identitySha256
}

function validChangeResult(result: ChangeResultDetail, inputs: ChangeInputs): boolean {
  return result.status === 'SUCCEEDED'
    && result.classes.length === 6
    && result.classes.every((item, index) => item.id === index)
    && result.before.result_id === inputs.before.resultId
    && result.before.identity_sha256 === inputs.before.identitySha256
    && result.after.result_id === inputs.after.resultId
    && result.after.identity_sha256 === inputs.after.identitySha256
    && result.matrix_m2.length === 6
    && result.matrix_m2.every(row => (
      row.length === 6 && row.every(value => Number.isFinite(value) && value >= 0)
    ))
    && Number.isFinite(result.common_valid_area_m2)
    && result.common_valid_area_m2 > 0
}

function changeFailure(error: unknown, fallback: string): {
  reason: string
  errorCode: string | null
  periods: ChangeResultErrorData['periods']
  hasResponse: boolean
  status: number | null
} {
  if (!isAxiosError(error)) {
    return {
      reason: getApiErrorMessage(error, fallback),
      errorCode: null,
      periods: undefined,
      hasResponse: false,
      status: null,
    }
  }
  const envelope = error.response?.data as {
    data?: ChangeResultErrorData
  } | undefined
  return {
    reason: getApiErrorMessage(error, fallback),
    errorCode: envelope?.data?.error_code || null,
    periods: envelope?.data?.periods,
    hasResponse: error.response !== undefined,
    status: error.response?.status || null,
  }
}

export function createChangeSession(api: ChangeSessionApi): ChangeSession {
  const models = ref<ModelRecord[]>([])
  const selectedModelId = shallowRef<number | null>(null)
  const unit = shallowRef<AreaUnit>('ha')
  const isLoadingModels = shallowRef(false)
  const change = shallowRef<ChangeMatrixState>({ kind: 'idle' })
  const slots: Record<ChangePeriod, PeriodSlot> = {
    before: createSlot(),
    after: createSlot(),
  }
  let destroyed = false
  let changeRevision = 0
  let activeChangeInputs: ChangeInputs | null = null
  let pendingChange: PendingChange | null = null

  const view = computed<ChangeSessionView>(() => ({
    models: models.value,
    selectedModelId: selectedModelId.value,
    beforeImage: slots.before.image.value,
    afterImage: slots.after.image.value,
    unit: unit.value,
    isLoadingModels: isLoadingModels.value,
    before: slots.before.state.value,
    after: slots.after.state.value,
    change: change.value,
    canDetectChange: currentInputs() !== null,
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

  function currentInputs(): ChangeInputs | null {
    const modelId = selectedModelId.value
    const before = slots.before.confirmed
    const after = slots.after.confirmed
    if (modelId === null || before === null || after === null) return null
    if (before.modelId !== modelId || after.modelId !== modelId) return null
    return { modelId, before, after }
  }

  function clearChange(): void {
    changeRevision += 1
    activeChangeInputs = null
    pendingChange = null
    change.value = { kind: 'idle' }
  }

  function hasResolvingPeriod(): boolean {
    return slots.before.state.value.kind === 'resolving'
      || slots.after.state.value.kind === 'resolving'
  }

  function acceptPendingChange(): void {
    if (pendingChange === null || hasResolvingPeriod()) return
    const inputs = currentInputs()
    if (inputs === null || !sameInputs(inputs, pendingChange.inputs)) {
      clearChange()
      return
    }
    change.value = {
      kind: 'ready',
      requestId: pendingChange.result.request_id,
      result: pendingChange.result,
    }
    pendingChange = null
  }

  function reconcileChange(): void {
    if (activeChangeInputs !== null) {
      const inputs = currentInputs()
      if (inputs === null || !sameInputs(inputs, activeChangeInputs)) {
        clearChange()
        return
      }
    }
    acceptPendingChange()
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
        reason: getApiErrorMessage(error, '面积统计失败'),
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
      slots[period].confirmed = null
      setState(period, { kind: 'missing', ...selection })
      reconcileChange()
      return
    }
    if (resolution.status === 'PROCESSING') {
      slots[period].confirmed = null
      setState(period, { kind: 'processing', ...selection })
      reconcileChange()
      return
    }
    if (resolution.status === 'FAILED') {
      slots[period].confirmed = null
      setState(period, {
        kind: 'failed',
        ...selection,
        reason: resolution.failure_detail || '识别结果生成失败',
      })
      reconcileChange()
      return
    }
    if (resolution.status === 'UNAVAILABLE') {
      slots[period].confirmed = null
      setState(period, {
        kind: 'unavailable',
        ...selection,
        reason: '识别结果文件不可用',
      })
      reconcileChange()
      return
    }

    const matched = matchedResult(selection, resolution.result)
    if (matched === null) {
      slots[period].confirmed = null
      setState(period, {
        kind: 'unavailable',
        ...selection,
        reason: '返回结果与当前影像或模型不一致',
      })
      reconcileChange()
      return
    }
    slots[period].confirmed = matched
    reconcileChange()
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
      acceptPendingChange()
      return
    }
    if (resolution.result.area_status === 'FAILED') {
      setState(period, {
        kind: 'area-failed',
        ...matched,
        reason: resolution.result.area_failure_detail || '面积统计失败',
      })
      acceptPendingChange()
      return
    }
    acceptPendingChange()
    await calculateAreas(period, revision, matched)
  }

  async function resolvePeriod(period: ChangePeriod): Promise<void> {
    const slot = slots[period]
    const image = slot.image.value
    const modelId = selectedModelId.value
    if (image === null || modelId === null) {
      slot.confirmed = null
      setState(period, { kind: 'empty' })
      reconcileChange()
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
      const status = isAxiosError(error) ? error.response?.status : undefined
      if (status === 409) {
        setState(period, {
          kind: 'busy',
          ...selection,
          reason: getApiErrorMessage(error, '识别结果正在使用，请稍后重新查询'),
        })
      } else {
        setState(period, {
          kind: 'failed',
          ...selection,
          reason: getApiErrorMessage(error, '查询识别结果失败'),
        })
      }
      reconcileChange()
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
    clearChange()
    for (const slot of Object.values(slots)) {
      slot.revision += 1
      slot.confirmed = null
      slot.state.value = { kind: 'empty' }
    }
    if (modelId !== null) await Promise.all([resolvePeriod('before'), resolvePeriod('after')])
  }

  async function selectImage(period: ChangePeriod, image: ImageRecord | null): Promise<void> {
    const slot = slots[period]
    slot.revision += 1
    slot.image.value = image
    slot.confirmed = null
    slot.state.value = { kind: 'empty' }
    clearChange()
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

  function payloadFor(requestId: string, inputs: ChangeInputs): CreateChangeResultPayload {
    return {
      request_id: requestId,
      before_image_id: inputs.before.image.id,
      after_image_id: inputs.after.image.id,
      model_id: inputs.modelId,
      before_result_id: inputs.before.resultId,
      before_identity_sha256: inputs.before.identitySha256,
      after_result_id: inputs.after.resultId,
      after_identity_sha256: inputs.after.identitySha256,
    }
  }

  function acceptChangeResponse(
    response: ChangeResultDetail | ChangeResultReference,
    inputs: ChangeInputs,
    revision: number,
  ): void {
    if (destroyed || revision !== changeRevision || activeChangeInputs === null) return
    if (!sameInputs(inputs, activeChangeInputs)) return
    if (change.value.kind === 'idle') return
    const expectedRequestId = change.value.requestId
    if (response.request_id !== expectedRequestId) {
      change.value = {
        kind: 'failed',
        requestId: expectedRequestId,
        reason: '变化分析响应的请求标识不一致',
        errorCode: null,
        periods: undefined,
      }
      return
    }
    if (response.status === 'PROCESSING') {
      change.value = {
        kind: 'confirming',
        requestId: response.request_id,
        reason: '变化分析仍在计算，请继续查询。',
      }
      return
    }
    if (!validChangeResult(response as ChangeResultDetail, inputs)) {
      change.value = {
        kind: 'failed',
        requestId: response.request_id,
        reason: '变化分析结果与当前两期身份不一致',
        errorCode: null,
        periods: undefined,
      }
      return
    }
    if (hasResolvingPeriod()) {
      pendingChange = { inputs, result: response as ChangeResultDetail }
      return
    }
    change.value = {
      kind: 'ready',
      requestId: response.request_id,
      result: response as ChangeResultDetail,
    }
  }

  async function refreshChange(): Promise<void> {
    if (activeChangeInputs === null || change.value.kind === 'idle') return
    const inputs = activeChangeInputs
    const revision = changeRevision
    const requestId = change.value.requestId
    change.value = {
      kind: 'confirming',
      requestId,
      reason: '正在确认变化分析执行结果…',
    }
    try {
      const response = await api.getChangeResult(requestId)
      acceptChangeResponse(response, inputs, revision)
    } catch (error) {
      if (destroyed || revision !== changeRevision) return
      const failure = changeFailure(error, '暂时无法确认变化分析结果')
      if (!failure.hasResponse || failure.status === 404) {
        change.value = {
          kind: 'confirming',
          requestId,
          reason: failure.reason,
        }
      } else {
        change.value = {
          kind: 'failed',
          requestId,
          reason: failure.reason,
          errorCode: failure.errorCode,
          periods: failure.periods,
        }
      }
    }
  }

  async function detectChange(): Promise<void> {
    const inputs = currentInputs()
    if (inputs === null) return
    changeRevision += 1
    const revision = changeRevision
    const requestId = globalThis.crypto.randomUUID()
    activeChangeInputs = inputs
    pendingChange = null
    change.value = { kind: 'calculating', requestId }
    try {
      const response = await api.createChangeResult(payloadFor(requestId, inputs))
      acceptChangeResponse(response, inputs, revision)
    } catch (error) {
      if (destroyed || revision !== changeRevision) return
      const failure = changeFailure(error, '变化分析失败')
      if (!failure.hasResponse) {
        change.value = {
          kind: 'confirming',
          requestId,
          reason: '请求已中断，正在确认服务端执行结果…',
        }
        await refreshChange()
        return
      }
      change.value = {
        kind: 'failed',
        requestId,
        reason: failure.reason,
        errorCode: failure.errorCode,
        periods: failure.periods,
      }
    }
  }

  function setUnit(nextUnit: AreaUnit): void {
    unit.value = nextUnit
  }

  function destroy(): void {
    if (destroyed) return
    destroyed = true
    clearChange()
    for (const slot of Object.values(slots)) {
      slot.revision += 1
      slot.image.value = null
      slot.confirmed = null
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
    detectChange,
    refreshChange,
    setUnit,
    destroy,
  }
}
