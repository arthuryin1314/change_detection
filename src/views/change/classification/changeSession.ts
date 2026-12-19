import { isAxiosError } from 'axios'
import { computed, shallowRef, type ComputedRef, type ShallowRef } from 'vue'
import type { ProductionCatalog, ProductionModel } from '@/types/model/productionCatalog'
import type {
  ChangePeriodProgress,
  ChangeResultDetail,
  ChangeResultErrorData,
  ChangeResultReference,
  ChangeResultSnapshot,
  CreateChangeResultPayload,
  RetryChangeResultPayload,
} from '@/types/change/classification'
import type { ImageRecord } from '@/types/image/catalog'
import type {
  IdentificationAreaSummary,
  IdentificationClassDefinition,
} from '@/types/identification/results'
import type { AreaUnit } from '@/types/common'
import { getApiErrorMessage } from '@/utils/http/apiError'
import { changeProcessingPhases, describeChangePeriods, type ChangePeriodFeedback } from './changeProgress'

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
  | ({ kind: 'queued' } & Selection)
  | ({ kind: 'processing' } & Selection)
  | ({ kind: 'prepared'; resultId: string; identitySha256: string } & Selection)
  | ({ kind: 'failed'; reason: string } & Selection)
  | ({ kind: 'calculating' } & MatchedResult)
  | ({ kind: 'area-failed'; reason: string } & MatchedResult)
  | ({ kind: 'ready'; classAreaM2: number[] } & MatchedResult)

export type ChangeMatrixState =
  | { kind: 'idle' }
  | { kind: 'calculating'; requestId: string }
  | {
    kind: 'confirming'
    requestId: string
    phase: string
    reason: string
    periods?: ChangePeriodFeedback
  }
  | { kind: 'query-paused'; requestId: string; reason: string }
  | {
    kind: 'failed'
    requestId: string
    reason: string
    errorCode: string | null
    retryable: boolean
    periods: ChangePeriodFeedback
  }
  | { kind: 'ready'; requestId: string; result: ChangeResultDetail; periods: ChangePeriodFeedback }

export interface ChangeSessionApi {
  modelCatalog(): ProductionCatalog
  calculateIdentificationResultAreas(
    resultId: string,
    identitySha256: string,
  ): Promise<IdentificationAreaSummary>
  createChangeResult(
    payload: CreateChangeResultPayload,
  ): Promise<ChangeResultDetail | ChangeResultReference>
  retryChangeResult(
    requestId: string,
    payload: RetryChangeResultPayload,
  ): Promise<ChangeResultDetail | ChangeResultReference>
  getChangeResult(
    requestId: string,
  ): Promise<ChangeResultDetail | ChangeResultReference>
}

export interface ChangeSessionScheduler {
  setTimeout(callback: () => void | Promise<void>, delay: number): unknown
  clearTimeout(handle: unknown): void
}

export interface ChangeSessionStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface ChangeSessionOptions {
  userId?: number
  scheduler?: ChangeSessionScheduler
  storage?: ChangeSessionStorage
}

export interface ChangeReportReference {
  changeResultId: number
  beforeImageName: string
  afterImageName: string
  detectedAt: string
}

export interface ChangeSessionView {
  models: ProductionModel[]
  selectedModelId: number | null
  beforeImage: ImageRecord | null
  afterImage: ImageRecord | null
  unit: AreaUnit
  isLoadingModels: boolean
  modelUnavailable: boolean
  before: ChangePeriodState
  after: ChangePeriodState
  change: ChangeMatrixState
  canDetectChange: boolean
  sameImageSelected: boolean
  lastSuccessfulReport: ChangeReportReference | null
}

export interface ChangeSession {
  readonly view: ComputedRef<ChangeSessionView>
  selectModel(modelId: number | null): Promise<void>
  selectImage(period: ChangePeriod, image: ImageRecord | null): Promise<void>
  updateSelectedImage(period: ChangePeriod, image: ImageRecord | null): void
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
}

type ChangeInputs = {
  modelId: number
  beforeImage: ImageRecord
  afterImage: ImageRecord
}

type ActiveJob = ChangeInputs & {
  requestId: string
  revision: number
  queryFailures: number
  polling: boolean
  periodSources: Partial<Record<ChangePeriod, string>>
}

type StoredJob = ChangeInputs & {
  requestId: string
  pauseReason?: string
}

const POLL_INTERVAL_MS = 2000
const MAX_QUERY_RETRIES = 3
const MISMATCHED_RESPONSE = '返回的结果与当前任务编号或输入不一致。可点击“继续查询”。'

const defaultScheduler: ChangeSessionScheduler = {
  setTimeout(callback, delay) {
    return globalThis.setTimeout(() => {
      void callback()
    }, delay)
  },
  clearTimeout(handle) {
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>)
  },
}

function browserStorage(): ChangeSessionStorage | undefined {
  return typeof sessionStorage === 'undefined' ? undefined : sessionStorage
}

function createSlot(): PeriodSlot {
  return {
    image: shallowRef<ImageRecord | null>(null),
    state: shallowRef<ChangePeriodState>({ kind: 'empty' }),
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
    && left.beforeImage.id === right.beforeImage.id
    && left.afterImage.id === right.afterImage.id
}

function responseMatchesInputs(
  response: ChangeResultReference,
  inputs: ChangeInputs,
): boolean {
  return response.inputs.model_id === inputs.modelId
    && response.inputs.before_image_id === inputs.beforeImage.id
    && response.inputs.after_image_id === inputs.afterImage.id
}

function validChangeResult(
  result: ChangeResultDetail,
  inputs: ChangeInputs,
): boolean {
  return result.status === 'SUCCEEDED'
    && responseMatchesInputs(result, inputs)
    && validClassDefinitions(result.classes)
    && result.periods.before.status === 'SUCCEEDED'
    && result.periods.after.status === 'SUCCEEDED'
    && result.periods.before.result_id === result.before.result_id
    && result.periods.before.identity_sha256 === result.before.identity_sha256
    && result.periods.after.result_id === result.after.result_id
    && result.periods.after.identity_sha256 === result.after.identity_sha256
    && result.matrix_m2.length === 6
    && result.matrix_m2.every(row => (
      row.length === 6 && row.every(value => Number.isFinite(value) && value >= 0)
    ))
    && Number.isFinite(result.common_valid_area_m2)
    && result.common_valid_area_m2 > 0
}

function parseFailure(error: unknown, fallback: string): {
  reason: string
  errorCode: string | null
  retryable: boolean
  periods: ChangeResultErrorData['periods']
  status: number | null
  taskFailed: boolean
  requestId: string | undefined
  timedOut: boolean
  queryRetryable: boolean
  submissionUnconfirmed: boolean
} {
  if (!isAxiosError(error)) {
    return {
      reason: getApiErrorMessage(error, fallback),
      errorCode: null,
      retryable: false,
      periods: undefined,
      status: null,
      taskFailed: false,
      requestId: undefined,
      timedOut: false,
      queryRetryable: false,
      submissionUnconfirmed: false,
    }
  }
  const envelope = error.response?.data as {
    message?: string
    data?: ChangeResultErrorData
  } | undefined
  const errorCode = envelope?.data?.error_code || null
  const status = error.response?.status ?? null
  const taskFailed = envelope?.data?.status === 'FAILED'
  const timedOut = error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT' || status === 504
  const rejected = taskFailed || errorCode === 'CHANGE_DETECTION_DISABLED' || errorCode === 'INFERENCE_UNAVAILABLE'
  return {
    reason: envelope?.message || getApiErrorMessage(error, fallback),
    errorCode,
    retryable: envelope?.data?.retryable === true,
    periods: envelope?.data?.periods,
    status,
    taskFailed,
    requestId: envelope?.data?.request_id,
    timedOut,
    queryRetryable: status === null
      ? timedOut || error.code === 'ERR_NETWORK' || error.code === 'ECONNRESET'
      : [500, 502, 503, 504].includes(status),
    submissionUnconfirmed: !rejected && (status === null || status >= 500),
  }
}

function isStoredJob(value: unknown): value is StoredJob {
  if (typeof value !== 'object' || value === null) return false
  const job = value as Partial<StoredJob>
  return typeof job.requestId === 'string'
    && (job.pauseReason === undefined || typeof job.pauseReason === 'string')
    && typeof job.modelId === 'number'
    && typeof job.beforeImage === 'object'
    && job.beforeImage !== null
    && typeof job.beforeImage.id === 'number'
    && typeof job.afterImage === 'object'
    && job.afterImage !== null
    && typeof job.afterImage.id === 'number'
}

export function createChangeSession(
  api: ChangeSessionApi,
  options: ChangeSessionOptions = {},
): ChangeSession {
  const selectedModelId = shallowRef<number | null>(null)
  const unit = shallowRef<AreaUnit>('ha')
  const change = shallowRef<ChangeMatrixState>({ kind: 'idle' })
  const lastSuccessfulReport = shallowRef<ChangeReportReference | null>(null)
  const slots: Record<ChangePeriod, PeriodSlot> = {
    before: createSlot(),
    after: createSlot(),
  }
  const scheduler = options.scheduler || defaultScheduler
  const storage = options.storage || browserStorage()
  const storageKey = options.userId === undefined
    ? undefined
    : `change-analysis:${options.userId}`
  let destroyed = false
  let revision = 0
  let activeJob: ActiveJob | null = null
  let pollHandle: unknown

  const sameImageSelected = computed(() => {
    const before = slots.before.image.value
    const after = slots.after.image.value
    return before !== null && after !== null && before.id === after.id
  })
  const selectedModelAvailable = computed(() => api.modelCatalog().models.some(model => model.id === selectedModelId.value))

  const view = computed<ChangeSessionView>(() => ({
    models: api.modelCatalog().models,
    selectedModelId: selectedModelId.value,
    beforeImage: slots.before.image.value,
    afterImage: slots.after.image.value,
    unit: unit.value,
    isLoadingModels: api.modelCatalog().status === 'loading',
    modelUnavailable: api.modelCatalog().status === 'ready' && selectedModelId.value !== null && !selectedModelAvailable.value,
    before: slots.before.state.value,
    after: slots.after.state.value,
    change: change.value,
    canDetectChange: api.modelCatalog().status === 'ready' && selectedModelAvailable.value
      && currentInputs() !== null && !sameImageSelected.value
      && change.value.kind !== 'calculating' && change.value.kind !== 'confirming',
    sameImageSelected: sameImageSelected.value,
    lastSuccessfulReport: lastSuccessfulReport.value,
  }))

  function currentInputs(): ChangeInputs | null {
    const modelId = selectedModelId.value
    const beforeImage = slots.before.image.value
    const afterImage = slots.after.image.value
    if (modelId === null || beforeImage === null || afterImage === null) return null
    return { modelId, beforeImage, afterImage }
  }

  function current(job: ActiveJob): boolean {
    return !destroyed && activeJob === job && job.revision === revision
  }

  function cancelPoll(): void {
    if (pollHandle === undefined) return
    scheduler.clearTimeout(pollHandle)
    pollHandle = undefined
  }

  function removeStoredJob(): void {
    if (storage !== undefined && storageKey !== undefined) {
      storage.removeItem(storageKey)
    }
  }

  function persist(job: ActiveJob, pauseReason?: string): void {
    if (storage === undefined || storageKey === undefined) return
    const stored: StoredJob = {
      requestId: job.requestId,
      modelId: job.modelId,
      beforeImage: job.beforeImage,
      afterImage: job.afterImage,
      pauseReason,
    }
    storage.setItem(storageKey, JSON.stringify(stored))
  }

  function clearForSelectionChange(): void {
    revision += 1
    activeJob = null
    cancelPoll()
    removeStoredJob()
    slots.before.state.value = { kind: 'empty' }
    slots.after.state.value = { kind: 'empty' }
    change.value = { kind: 'idle' }
  }

  function pauseQuery(job: ActiveJob, reason: string): void {
    cancelPoll()
    change.value = { kind: 'query-paused', requestId: job.requestId, reason }
    persist(job, reason)
  }

  function schedulePoll(job: ActiveJob, delay = POLL_INTERVAL_MS): void {
    cancelPoll()
    if (!current(job)) return
    pollHandle = scheduler.setTimeout(async () => {
      pollHandle = undefined
      await poll(job)
    }, delay)
  }

  function acceptPeriodFeedback(
    job: ActiveJob,
    progress: Partial<ChangeResultReference['periods']>,
    errors?: ChangeResultErrorData['periods'],
  ): ChangePeriodFeedback {
    const periods = describeChangePeriods(progress, errors)
    for (const period of ['before', 'after'] as const) {
      const feedback = periods[period]
      if (feedback.source === undefined) feedback.source = job.periodSources[period]
      else job.periodSources[period] = feedback.source
    }
    return periods
  }

  function updatePeriodProgress(
    period: ChangePeriod,
    progress: ChangePeriodProgress,
    job: ActiveJob,
    feedback: ChangePeriodFeedback[ChangePeriod],
  ): void {
    const selection: Selection = {
      image: period === 'before' ? job.beforeImage : job.afterImage,
      modelId: job.modelId,
    }
    if (feedback.failed) {
      slots[period].state.value = { kind: 'failed', ...selection, reason: feedback.reason ?? feedback.status }
      return
    }
    if (progress.status === 'PROCESSING') {
      slots[period].state.value = { kind: 'processing', ...selection }
      return
    }
    if (
      progress.status === 'SUCCEEDED'
      && progress.result_id !== undefined
      && progress.identity_sha256 !== undefined
    ) {
      slots[period].state.value = {
        kind: 'prepared',
        ...selection,
        resultId: progress.result_id,
        identitySha256: progress.identity_sha256,
      }
      return
    }
    slots[period].state.value = { kind: 'queued', ...selection }
  }

  function failJob(
    job: ActiveJob,
    failure: {
      reason: string
      errorCode: string | null
      retryable: boolean
      periods: ChangeResultErrorData['periods']
      progress?: ChangeResultReference['periods']
    },
  ): void {
    if (!current(job)) return
    cancelPoll()
    removeStoredJob()
    const knownProgress: Partial<ChangeResultReference['periods']> = failure.progress ?? {
      before: slots.before.state.value.kind === 'prepared' ? { status: 'SUCCEEDED' } : undefined,
      after: slots.after.state.value.kind === 'prepared' ? { status: 'SUCCEEDED' } : undefined,
    }
    const periods = acceptPeriodFeedback(job, knownProgress, failure.periods)
    const hasPeriodFailure = periods.before.failed || periods.after.failed
    for (const period of ['before', 'after'] as const) {
      const feedback = periods[period]
      if (failure.progress !== undefined) updatePeriodProgress(period, failure.progress[period], job, feedback)
      const state = slots[period].state.value
      if (state.kind === 'prepared' && !feedback.failed) continue
      if (state.kind === 'queued' || state.kind === 'processing' || state.kind === 'prepared' || state.kind === 'failed') {
        let reason = failure.reason
        if (feedback.failed) reason = feedback.reason ?? feedback.status
        else if (knownProgress[period]?.status === 'SUCCEEDED') reason = '本期分类结果已就绪，变化分析未完成。'
        else if (hasPeriodFailure) reason = '变化分析未完成，本期面积暂不可用。'
        slots[period].state.value = {
          kind: 'failed',
          image: state.image,
          modelId: state.modelId,
          reason,
        }
      }
    }
    change.value = {
      kind: 'failed',
      requestId: job.requestId,
      reason: failure.reason,
      errorCode: failure.errorCode,
      retryable: failure.retryable,
      periods,
    }
  }

  async function calculateAreas(
    period: ChangePeriod,
    job: ActiveJob,
    matched: MatchedResult,
  ): Promise<void> {
    slots[period].state.value = { kind: 'calculating', ...matched }
    try {
      const summary = await api.calculateIdentificationResultAreas(
        matched.resultId,
        matched.identitySha256,
      )
      if (!current(job)) return
      if (
        summary.result_id !== matched.resultId
        || summary.identity_sha256 !== matched.identitySha256
        || !validAreaValues(summary.class_area_m2)
      ) {
        slots[period].state.value = {
          kind: 'area-failed',
          ...matched,
          reason: '面积统计结果与当前识别结果不一致',
        }
        return
      }
      slots[period].state.value = {
        kind: 'ready',
        ...matched,
        classAreaM2: summary.class_area_m2,
      }
    } catch (error) {
      if (!current(job)) return
      slots[period].state.value = {
        kind: 'area-failed',
        ...matched,
        reason: getApiErrorMessage(error, '面积统计失败'),
      }
    }
  }

  async function acceptAreaSnapshot(
    period: ChangePeriod,
    job: ActiveJob,
    matched: MatchedResult,
    snapshot: ChangeResultSnapshot,
  ): Promise<void> {
    if (snapshot.area_status === 'SUCCEEDED') {
      const values = snapshot.class_area_m2 ?? null
      if (validAreaValues(values)) {
        slots[period].state.value = {
          kind: 'ready',
          ...matched,
          classAreaM2: values,
        }
      } else {
        slots[period].state.value = {
          kind: 'area-failed',
          ...matched,
          reason: '已保存的面积统计无效',
        }
      }
      return
    }
    if (snapshot.area_status === 'FAILED') {
      slots[period].state.value = {
        kind: 'area-failed',
        ...matched,
        reason: snapshot.area_failure_detail || '面积统计失败',
      }
      return
    }
    await calculateAreas(period, job, matched)
  }

  async function acceptResponse(
    response: ChangeResultDetail | ChangeResultReference,
    job: ActiveJob,
  ): Promise<void> {
    if (!current(job)) return
    if (response.request_id !== job.requestId || !responseMatchesInputs(response, job)) {
      pauseQuery(job, MISMATCHED_RESPONSE)
      return
    }
    if (response.status === 'PROCESSING') {
      const periods = acceptPeriodFeedback(job, response.periods)
      updatePeriodProgress('before', response.periods.before, job, periods.before)
      updatePeriodProgress('after', response.periods.after, job, periods.after)
      change.value = {
        kind: 'confirming',
        requestId: job.requestId,
        phase: response.phase,
        reason: changeProcessingPhases.get(response.phase)?.message ?? '变化分析正在后台处理…',
        periods,
      }
      persist(job)
      schedulePoll(job)
      return
    }
    if (response.status === 'FAILED') {
      failJob(job, {
        reason: response.error_message || '变化分析未完成',
        errorCode: response.error_code || response.error_data?.error_code || null,
        retryable: response.error_data?.retryable === true,
        periods: response.error_data?.periods,
        progress: response.periods,
      })
      return
    }
    if (!validChangeResult(response as ChangeResultDetail, job)) {
      failJob(job, {
        reason: '变化分析结果与当前输入或分类身份不一致',
        errorCode: null,
        retryable: false,
        periods: undefined,
      })
      return
    }

    cancelPoll()
    removeStoredJob()
    const result = response as ChangeResultDetail
    change.value = { kind: 'ready', requestId: job.requestId, result, periods: acceptPeriodFeedback(job, result.periods) }
    lastSuccessfulReport.value = {
      changeResultId: result.result_id,
      beforeImageName: job.beforeImage.image_name,
      afterImageName: job.afterImage.image_name,
      detectedAt: result.calculated_at,
    }
    const before: MatchedResult = {
      image: job.beforeImage,
      modelId: job.modelId,
      resultId: result.before.result_id,
      identitySha256: result.before.identity_sha256,
      classes: result.classes,
    }
    const after: MatchedResult = {
      image: job.afterImage,
      modelId: job.modelId,
      resultId: result.after.result_id,
      identitySha256: result.after.identity_sha256,
      classes: result.classes,
    }
    await Promise.all([
      acceptAreaSnapshot('before', job, before, result.before),
      acceptAreaSnapshot('after', job, after, result.after),
    ])
  }

  async function poll(job: ActiveJob, confirmSubmission = false): Promise<void> {
    if (!current(job) || job.polling) return
    job.polling = true
    try {
      const response = await api.getChangeResult(job.requestId)
      if (!current(job)) return
      job.queryFailures = 0
      await acceptResponse(response, job)
    } catch (error) {
      if (!current(job)) return
      const failure = parseFailure(error, '查询变化分析结果失败')
      if (failure.taskFailed) {
        if (failure.requestId === undefined || failure.requestId === job.requestId) failJob(job, failure)
        else pauseQuery(job, MISMATCHED_RESPONSE)
        return
      }
      job.queryFailures += 1
      if (!confirmSubmission && failure.queryRetryable && job.queryFailures <= MAX_QUERY_RETRIES) {
        const delay = POLL_INTERVAL_MS * 2 ** (job.queryFailures - 1)
        change.value = {
          kind: 'confirming',
          requestId: job.requestId,
          phase: 'RECONNECTING',
          reason: `暂时无法查询结果，${delay / 1000} 秒后自动重试，任务可能仍在后台执行…`,
        }
        schedulePoll(job, delay)
        return
      }
      const reason = failure.status === 404
        ? '暂未查到任务，受理和执行情况仍未确认。'
        : failure.timedOut ? '查询超时，暂时无法确认任务状态。' : '暂时无法确认任务状态。'
      pauseQuery(job, `${reason}可点击“继续查询”。`)
    } finally {
      job.polling = false
    }
  }

  async function selectModel(modelId: number | null): Promise<void> {
    if (modelId === selectedModelId.value) return
    if (modelId !== null && !api.modelCatalog().models.some(model => model.id === modelId)) {
      throw new Error('所选模型不在当前目录中')
    }
    clearForSelectionChange()
    selectedModelId.value = modelId
  }

  async function selectImage(
    period: ChangePeriod,
    image: ImageRecord | null,
  ): Promise<void> {
    if (image?.id === slots[period].image.value?.id) return
    clearForSelectionChange()
    slots[period].image.value = image
  }

  function updateSelectedImage(period: ChangePeriod, image: ImageRecord | null): void {
    slots[period].image.value = image
  }

  async function refresh(period: ChangePeriod): Promise<void> {
    if (
      slots[period].state.value.kind === 'area-failed'
      || slots[period].state.value.kind === 'ready'
    ) {
      await retryAreas(period)
      return
    }
    await refreshChange()
  }

  async function retryAreas(period: ChangePeriod): Promise<void> {
    const state = slots[period].state.value
    if (state.kind !== 'area-failed' && state.kind !== 'ready') return
    const job = activeJob
    if (job === null || !current(job)) return
    const matched: MatchedResult = {
      image: state.image,
      modelId: state.modelId,
      resultId: state.resultId,
      identitySha256: state.identitySha256,
      classes: state.classes,
    }
    await calculateAreas(period, job, matched)
  }

  function beginJob(inputs: ChangeInputs): ActiveJob {
    revision += 1
    cancelPoll()
    const job: ActiveJob = {
      ...inputs,
      requestId: globalThis.crypto.randomUUID(),
      revision,
      queryFailures: 0,
      polling: false,
      periodSources: {},
    }
    activeJob = job
    slots.before.state.value = {
      kind: 'queued',
      image: inputs.beforeImage,
      modelId: inputs.modelId,
    }
    slots.after.state.value = {
      kind: 'queued',
      image: inputs.afterImage,
      modelId: inputs.modelId,
    }
    change.value = { kind: 'calculating', requestId: job.requestId }
    persist(job, '上次提交的受理状态未确认。可点击“继续查询”。')
    return job
  }

  async function detectChange(): Promise<void> {
    if (destroyed || !view.value.canDetectChange) return
    const inputs = currentInputs()
    if (inputs === null) return
    const failed = change.value.kind === 'failed' && change.value.retryable
      && activeJob !== null && sameInputs(activeJob, inputs)
      ? activeJob
      : null
    const originalRequestId = failed?.requestId
    const job = beginJob(inputs)
    try {
      const response = originalRequestId === undefined
        ? await api.createChangeResult({
          request_id: job.requestId,
          before_image_id: job.beforeImage.id,
          after_image_id: job.afterImage.id,
          model_id: job.modelId,
        })
        : await api.retryChangeResult(originalRequestId, {
          request_id: job.requestId,
        })
      await acceptResponse(response, job)
    } catch (error) {
      if (!current(job)) return
      const failure = parseFailure(error, '提交变化分析任务失败')
      if (failure.taskFailed && failure.requestId !== undefined && failure.requestId !== job.requestId) {
        pauseQuery(job, MISMATCHED_RESPONSE)
        return
      }
      if (failure.submissionUnconfirmed) {
        const reason = failure.timedOut ? '提交超时，任务受理状态未确认' : '任务受理状态未确认'
        change.value = {
          kind: 'confirming',
          requestId: job.requestId,
          phase: 'CONFIRMING_SUBMISSION',
          reason: `${reason}，正在按原请求编号查询一次…`,
        }
        await poll(job, true)
        return
      }
      failJob(job, failure)
    }
  }

  async function refreshChange(): Promise<void> {
    if (change.value.kind !== 'confirming' && change.value.kind !== 'query-paused') return
    const job = activeJob
    if (job === null || !current(job) || job.polling) return
    cancelPoll()
    if (change.value.kind === 'query-paused') {
      job.queryFailures = 0
      change.value = {
        kind: 'confirming',
        requestId: job.requestId,
        phase: 'QUERYING',
        reason: '正在查询变化分析结果…',
      }
    }
    await poll(job)
  }

  function setUnit(value: AreaUnit): void {
    unit.value = value
  }

  function destroy(): void {
    destroyed = true
    revision += 1
    cancelPoll()
  }

  function restore(): void {
    if (storage === undefined || storageKey === undefined) return
    const raw = storage.getItem(storageKey)
    if (raw === null) return
    let value: unknown
    try {
      value = JSON.parse(raw)
    } catch {
      removeStoredJob()
      return
    }
    if (!isStoredJob(value)) {
      removeStoredJob()
      return
    }
    selectedModelId.value = value.modelId
    slots.before.image.value = value.beforeImage
    slots.after.image.value = value.afterImage
    slots.before.state.value = {
      kind: 'queued',
      image: value.beforeImage,
      modelId: value.modelId,
    }
    slots.after.state.value = {
      kind: 'queued',
      image: value.afterImage,
      modelId: value.modelId,
    }
    const job: ActiveJob = {
      ...value,
      revision,
      queryFailures: 0,
      polling: false,
      periodSources: {},
    }
    activeJob = job
    if (value.pauseReason !== undefined) {
      change.value = { kind: 'query-paused', requestId: job.requestId, reason: value.pauseReason }
      return
    }
    change.value = {
      kind: 'confirming',
      requestId: value.requestId,
      phase: 'RESTORING',
      reason: '正在恢复上次未完成的变化分析…',
    }
    schedulePoll(job)
  }

  restore()

  return {
    view,
    selectModel,
    selectImage,
    updateSelectedImage,
    refresh,
    retryAreas,
    detectChange,
    refreshChange,
    setUnit,
    destroy,
  }
}
