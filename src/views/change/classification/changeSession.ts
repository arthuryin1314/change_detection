import { isAxiosError } from 'axios'
import { computed, shallowRef, type ComputedRef, type ShallowRef } from 'vue'
import type { ProductionCatalog, ProductionModel } from '@/types/model/productionCatalog'
import type {
  ChangePeriodSnapshot,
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
import { getPublicErrorMessage, getRequestError } from '@/utils/http/apiError'
import { changeProcessingPhases, describeChangePeriods, PERIOD_CLASSIFICATION_READY, type ChangePeriodFeedback } from './changeProgress'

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
  | { kind: 'rejected'; requestId: string; reason: string; errorCode: string | null }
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
  lastKnownProgress?: string
}

type StoredJob = ChangeInputs & {
  requestId: string
  pauseReason?: string
  lastKnownProgress?: string
}

const POLL_INTERVAL_MS = 2000
const MAX_QUERY_RETRIES = 3
const MISMATCHED_RESPONSE = '暂时无法确认这次检测的状态，原任务编号已保留。请点“继续查询”，不用重新提交。'
const RETRY_AREA = '请点“重试面积统计”，无需重新检测。'
const AREA_UNAVAILABLE = `暂时无法显示这期的面积。${RETRY_AREA}`
const INVALID_CHANGE_AREA = '本次变化面积计算异常，无法生成统计。服务器出现问题，请联系开发人员。'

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
  kind: ReturnType<typeof getRequestError>['kind']
  notified: boolean
  errorCode: string | null
  retryable: boolean
  periods: ChangeResultErrorData['periods']
  status: number | null
  taskFailed: boolean
  requestId: string | undefined
  queryRetryable: boolean
  submissionUnconfirmed: boolean
} {
  const failure = getRequestError(error, fallback)
  const { kind, data, notified } = failure
  const errorCode = data?.error_code ?? null
  const status = failure.status ?? null
  const taskFailed = data?.status === 'FAILED'
  const transient = ['network', 'timeout', 'server', 'gateway', 'invalid-response'].includes(kind)
  const rejected = ['CHANGE_DETECTION_DISABLED', 'INFERENCE_UNAVAILABLE', 'RESOURCE_BUSY'].includes(errorCode ?? '')
  const progress = isAxiosError<{ data?: ChangeResultErrorData }>(error) ? error.response?.data?.data?.periods : undefined
  return {
    reason: taskFailed && data?.reason_code === 'INVALID_CHANGE_AREA' ? INVALID_CHANGE_AREA : failure.message,
    kind,
    notified,
    errorCode,
    retryable: data?.retryable === true,
    periods: progress,
    status,
    taskFailed,
    requestId: data?.request_id,
    queryRetryable: transient,
    submissionUnconfirmed: !taskFailed && !rejected && (transient || kind === 'unknown'),
  }
}

function isStoredJob(value: unknown): value is StoredJob {
  if (typeof value !== 'object' || value === null) return false
  const job = value as Partial<StoredJob>
  return typeof job.requestId === 'string'
    && (job.pauseReason === undefined || typeof job.pauseReason === 'string')
    && (job.lastKnownProgress === undefined || typeof job.lastKnownProgress === 'string')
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
    isLoadingModels: api.modelCatalog().status === 'loading',
    modelUnavailable: api.modelCatalog().status === 'ready' && selectedModelId.value !== null && !selectedModelAvailable.value,
    before: slots.before.state.value,
    after: slots.after.state.value,
    change: change.value,
    canDetectChange: api.modelCatalog().status === 'ready' && selectedModelAvailable.value
      && currentInputs() !== null && !sameImageSelected.value
      && change.value.kind !== 'calculating' && change.value.kind !== 'confirming'
      && change.value.kind !== 'query-paused',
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
      lastKnownProgress: job.lastKnownProgress,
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
    progress: Record<ChangePeriod, ChangePeriodSnapshot>,
  ): ChangePeriodFeedback {
    const periods = describeChangePeriods(progress)
    for (const period of ['before', 'after'] as const) {
      const feedback = periods[period]
      if (feedback.source === undefined) feedback.source = job.periodSources[period]
      else job.periodSources[period] = feedback.source
    }
    return periods
  }

  function updatePeriodProgress(
    period: ChangePeriod,
    progress: ChangePeriodSnapshot,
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
    // GET 失败直接返回分期快照，POST 重放还会单独返回常规进度。
    function snapshot(period: ChangePeriod): ChangePeriodSnapshot {
      const state = slots[period].state.value
      const prepared = state.kind === 'prepared'
        ? { status: 'SUCCEEDED' as const, result_id: state.resultId, identity_sha256: state.identitySha256 }
        : undefined
      return { ...prepared, ...failure.progress?.[period], ...failure.periods?.[period] }
    }
    const knownProgress = { before: snapshot('before'), after: snapshot('after') }
    const periods = acceptPeriodFeedback(job, knownProgress)
    for (const period of ['before', 'after'] as const) {
      if (periods[period].reason === failure.reason) periods[period].reason = undefined
      updatePeriodProgress(period, knownProgress[period], job, periods[period])
      const state = slots[period].state.value
      if (state.kind !== 'queued' && state.kind !== 'processing' && state.kind !== 'failed') continue
      const reason = knownProgress[period].status === 'SUCCEEDED'
        ? PERIOD_CLASSIFICATION_READY
        : '本期面积暂不可用，请查看下方的检测进度。'
      slots[period].state.value = { ...state, kind: 'failed', reason }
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
          reason: `面积数据与这次分类结果对不上，暂不显示。${RETRY_AREA}`,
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
      const failure = getRequestError(error, '暂时无法显示这期的面积，请联系管理员检查这期的分类结果')
      let reason = AREA_UNAVAILABLE
      if (failure.data?.error_code === 'RESOURCE_BUSY') {
        reason = `${failure.message.replace(/[。！]$/, '')}。${RETRY_AREA}`
      } else if (failure.kind === 'server') {
        reason = `分类图已保存，暂时无法显示这期的面积。${failure.message}。`
      } else if (failure.kind === 'business') {
        reason = `${failure.message.replace(/[。！]$/, '')}。`
      } else if (failure.kind === 'network') {
        reason = `网络连接中断，暂时无法显示这期的面积。网络恢复后，${RETRY_AREA}`
      } else if (failure.kind === 'session-expired') {
        reason = `${failure.message}。`
      }
      slots[period].state.value = {
        kind: 'area-failed',
        ...matched,
        reason,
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
          reason: AREA_UNAVAILABLE,
        }
      }
      return
    }
    if (snapshot.area_status === 'FAILED') {
      slots[period].state.value = {
        kind: 'area-failed',
        ...matched,
        reason: AREA_UNAVAILABLE,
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
      const reason = changeProcessingPhases.get(response.phase)?.message ?? '变化分析正在后台处理…'
      job.lastKnownProgress = `上次更新 ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}，${reason}`
      change.value = {
        kind: 'confirming',
        requestId: job.requestId,
        phase: response.phase,
        reason,
        periods,
      }
      persist(job)
      schedulePoll(job)
      return
    }
    if (response.status === 'FAILED') {
      failJob(job, {
        reason: response.error_data?.reason_code === 'INVALID_CHANGE_AREA'
          ? INVALID_CHANGE_AREA : getPublicErrorMessage(response.error_message) ?? '检测未完成，请联系开发人员。',
        errorCode: response.error_code || response.error_data?.error_code || null,
        retryable: response.error_data?.retryable === true,
        periods: response.error_data?.periods,
        progress: response.periods,
      })
      return
    }
    if (!validChangeResult(response as ChangeResultDetail, job)) {
      pauseQuery(job, MISMATCHED_RESPONSE)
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
      const failure = parseFailure(error, '暂时无法查询检测进度')
      if (failure.notified) return
      if (failure.taskFailed) {
        if (failure.requestId === undefined || failure.requestId === job.requestId) failJob(job, failure)
        else pauseQuery(job, MISMATCHED_RESPONSE)
        return
      }
      const known = job.lastKnownProgress
      let reason = known === undefined
        ? '正在确认是否提交成功。已保留原任务编号。'
        : `暂时无法获取最新进度，任务已提交。${known}`
      if (failure.status === 404) {
        reason = known === undefined
          ? '暂时没查到这次任务。已保留原任务编号。'
          : `暂时没查到这次任务，原任务已提交。${known}`
      }
      const cause = failure.kind === 'timeout' ? '查询超时。' : ['server', 'session-expired'].includes(failure.kind)
        ? `${failure.reason}。` : ''
      const connection = failure.kind === 'network' ? '请检查网络，' : ''
      job.queryFailures += 1
      if (!confirmSubmission && failure.queryRetryable && job.queryFailures <= MAX_QUERY_RETRIES) {
        const delay = POLL_INTERVAL_MS * 2 ** (job.queryFailures - 1)
        change.value = {
          kind: 'confirming',
          requestId: job.requestId,
          phase: 'RECONNECTING',
          reason: `${cause}${reason}${connection}系统将在 ${delay / 1000} 秒后自动查询。`,
        }
        schedulePoll(job, delay)
        return
      }
      const next = connection === '' ? '请点“继续查询”，先不要重新提交。' : '请检查网络，恢复后点“继续查询”，先不要重新提交。'
      pauseQuery(job, `${cause}${reason}${next}`)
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
    persist(job, '正在确认是否提交成功。已保留原任务编号，请点击“继续查询”。')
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
      const failure = parseFailure(error, '暂时无法提交检测。请检查所选影像和模型后再试。')
      if (failure.notified) return
      if (failure.kind === 'cancelled') {
        pauseQuery(job, '正在确认是否提交成功。已保留原任务编号，请点击“继续查询”。')
        return
      }
      if (failure.taskFailed && failure.requestId !== undefined && failure.requestId !== job.requestId) {
        pauseQuery(job, MISMATCHED_RESPONSE)
        return
      }
      if (failure.submissionUnconfirmed) {
        const cause = failure.kind === 'network' ? '网络连接中断。' : failure.kind === 'server' ? `${failure.reason}。` : ''
        change.value = {
          kind: 'confirming',
          requestId: job.requestId,
          phase: 'CONFIRMING_SUBMISSION',
          reason: `${cause}正在确认是否提交成功。已保留原任务编号，请暂时留在本页。`,
        }
        await poll(job, true)
        return
      }
      if (failure.taskFailed) {
        failJob(job, failure)
        return
      }
      slots.before.state.value = { kind: 'empty' }
      slots.after.state.value = { kind: 'empty' }
      removeStoredJob()
      change.value = {
        kind: 'rejected',
        requestId: job.requestId,
        errorCode: failure.errorCode,
        reason: `${failure.reason.replace(/[。！]$/, '')}。所选影像和模型仍保留在本页。`,
      }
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
    destroy,
  }
}
