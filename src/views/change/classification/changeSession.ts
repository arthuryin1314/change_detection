import { computed, shallowRef, type ComputedRef, type ShallowRef } from 'vue'
import { getChangeResultFailure } from '@/api/change/classificationFailure'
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
  IdentificationArtifactCheck,
  IdentificationClassDefinition,
  ResultSourceSnapshot,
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
  | { kind: 'rejected' | 'deleted'; requestId: string; reason: string; errorCode: string | null }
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
  beforeFacts: PeriodFacts
  afterFacts: PeriodFacts
  change: ChangeMatrixState
  canDetectChange: boolean
  sameImageSelected: boolean
  lastSuccessfulReport: ChangeReportReference | null
  verification: 'idle' | 'checking' | 'failed'
}

export interface ChangeSession {
  readonly view: ComputedRef<ChangeSessionView>
  selectModel(modelId: number | null): Promise<void>
  selectImage(period: ChangePeriod, image: ImageRecord | null): Promise<void>
  updateSelectedImage(period: ChangePeriod, image: ImageRecord | null): void
  refresh(): Promise<void>
  retryAreas(period: ChangePeriod): Promise<void>
  detectChange(): Promise<void>
  refreshChange(): Promise<void>
  destroy(): void
}

type PeriodSlot = {
  image: ShallowRef<ImageRecord | null>
  state: ShallowRef<ChangePeriodState>
  facts: ShallowRef<PeriodFacts>
}

type PeriodFacts = { source?: ResultSourceSnapshot | null; artifactCheck?: IdentificationArtifactCheck }

type ChangeInputs = {
  modelId: number
  beforeImage: ImageRecord
  afterImage: ImageRecord
}

type SendSubmission = () => Promise<ChangeResultDetail | ChangeResultReference>

type ActiveJob = ChangeInputs & {
  requestId: string
  revision: number
  queryFailures: number
  polling: boolean
  periodSources: Partial<Record<ChangePeriod, string>>
  lastKnownProgress?: string
  resubmission?: { send: SendSubmission; versionId: number }
}

type StoredJob = ChangeInputs & {
  requestId: string
  pauseReason?: string
  lastKnownProgress?: string
}

const POLL_INTERVAL_MS = 2000
const MAX_QUERY_RETRIES = 3
const MISMATCHED_RESPONSE = '暂时无法确认这次检测的状态，原任务编号已保留。请点“继续查询”，不用重新提交。'
const UNCONFIRMED_SUBMISSION = '暂时无法确认检测任务是否已提交。原任务编号已保留，请点“继续查询”，不要重新提交。请保留本页。'
const RETRY_AREA = '请点“重试面积统计”，无需重新检测。'
const AREA_UNAVAILABLE = `暂时无法显示这期的面积。${RETRY_AREA}`
const INVALID_CHANGE_AREA = '系统算出的变化面积有误，无法生成面积统计。请联系开发人员。'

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
    facts: shallowRef<PeriodFacts>({}),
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
    && result.before.source_image_id === inputs.beforeImage.id
    && result.after.source_image_id === inputs.afterImage.id
    && (result.before.source == null || result.before.source.image.id === inputs.beforeImage.id)
    && (result.after.source == null || result.after.source.image.id === inputs.afterImage.id)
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
  const verification = shallowRef<ChangeSessionView['verification']>('idle')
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
  const selectedModel = computed(() => api.modelCatalog().models.find(model => model.id === selectedModelId.value))

  const view = computed<ChangeSessionView>(() => ({
    models: api.modelCatalog().models,
    selectedModelId: selectedModelId.value,
    beforeImage: slots.before.image.value,
    afterImage: slots.after.image.value,
    isLoadingModels: api.modelCatalog().status === 'loading',
    modelUnavailable: api.modelCatalog().status === 'ready' && selectedModelId.value !== null && selectedModel.value === undefined,
    before: slots.before.state.value,
    after: slots.after.state.value,
    beforeFacts: slots.before.facts.value,
    afterFacts: slots.after.facts.value,
    change: change.value,
    canDetectChange: api.modelCatalog().status === 'ready' && selectedModel.value !== undefined
      && currentInputs() !== null && !sameImageSelected.value
      && change.value.kind !== 'calculating' && change.value.kind !== 'confirming'
      && change.value.kind !== 'query-paused',
    sameImageSelected: sameImageSelected.value,
    lastSuccessfulReport: lastSuccessfulReport.value,
    verification: verification.value,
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
    verification.value = 'idle'
    revision += 1
    activeJob = null
    cancelPoll()
    removeStoredJob()
    slots.before.state.value = { kind: 'empty' }
    slots.after.state.value = { kind: 'empty' }
    slots.before.facts.value = {}
    slots.after.facts.value = {}
    change.value = { kind: 'idle' }
  }

  function pauseQuery(job: ActiveJob, reason: string): void {
    cancelPoll()
    change.value = { kind: 'query-paused', requestId: job.requestId, reason }
    persist(job, reason)
  }

  function rejectSubmission(job: ActiveJob, reason: string, errorCode: string | null): void {
    const deleted = errorCode === 'CHANGE_RESULT_DELETED'
    cancelPoll()
    activeJob = null
    removeStoredJob()
    slots.before.state.value = { kind: 'empty' }
    slots.after.state.value = { kind: 'empty' }
    slots.before.facts.value = {}
    slots.after.facts.value = {}
    change.value = {
      kind: deleted ? 'deleted' : 'rejected',
      requestId: job.requestId,
      errorCode,
      reason: deleted
        ? '这次检测的结果已删除。所选影像和模型仍保留在本页，可点“重新检测”发起新任务。'
        : `${reason.replace(/[。！]$/, '')}。所选影像和模型仍保留在本页。`,
    }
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
    const slot = slots[period]
    const previous = slot.state.value
    const selection: Selection = {
      image: period === 'before' ? job.beforeImage : job.afterImage,
      modelId: job.modelId,
    }
    const source = progress.result_source
    const sameResult = 'resultId' in previous && previous.resultId === progress.result_id
      && previous.identitySha256 === progress.identity_sha256
    if (source != null && (source.image.id !== selection.image.id || source.model.id !== selection.modelId)) return
    const previousFacts = sameResult ? slot.facts.value : {}
    slot.facts.value = {
      source: source === undefined ? previousFacts.source : source,
      artifactCheck: progress.artifact_check ?? previousFacts.artifactCheck,
    }
    if (feedback.failed) {
      slot.state.value = { kind: 'failed', ...selection, reason: feedback.reason ?? feedback.status }
      return
    }
    if (progress.status === 'PROCESSING') {
      slot.state.value = { kind: 'processing', ...selection }
      return
    }
    if (
      progress.status === 'SUCCEEDED'
      && progress.result_id !== undefined
      && progress.identity_sha256 !== undefined
    ) {
      const result = {
        ...selection,
        resultId: progress.result_id,
        identitySha256: progress.identity_sha256,
      }
      const area = progress.class_area_m2 ?? null
      if (progress.area_status === 'SUCCEEDED' && progress.classes !== undefined
        && validAreaValues(area) && validClassDefinitions(progress.classes)) {
        slot.state.value = { kind: 'ready', ...result, classAreaM2: area, classes: progress.classes }
      } else if (!sameResult || previous.kind !== 'ready') {
        slot.state.value = { kind: 'prepared', ...result }
      }
      return
    }
    slot.state.value = { kind: 'queued', ...selection }
  }

  function failJob(
    job: ActiveJob,
    failure: {
      reason: string
      reasonCode?: string
      errorCode: string | null
      retryable: boolean
      periods: ChangeResultErrorData['periods']
      progress?: ChangeResultReference['periods']
    },
  ): void {
    if (!current(job)) return
    const failureReason = failure.reasonCode === 'INVALID_CHANGE_AREA' ? INVALID_CHANGE_AREA : failure.reason
    cancelPoll()
    removeStoredJob()
    // GET 失败直接返回分期快照，POST 重放还会单独返回常规进度。
    function snapshot(period: ChangePeriod): ChangePeriodSnapshot {
      const state = slots[period].state.value
      const prepared = state.kind === 'prepared' || state.kind === 'ready'
        ? { status: 'SUCCEEDED' as const, result_id: state.resultId, identity_sha256: state.identitySha256 }
        : undefined
      return { ...prepared, ...failure.progress?.[period], ...failure.periods?.[period] }
    }
    const knownProgress = { before: snapshot('before'), after: snapshot('after') }
    const periods = acceptPeriodFeedback(job, knownProgress)
    for (const period of ['before', 'after'] as const) {
      if (periods[period].reason === failureReason) periods[period].reason = undefined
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
      reason: failureReason,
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
      const fallback = '暂时无法显示这期的面积，请点“重试面积统计”，无需重新检测'
      const failure = getRequestError(error, fallback)
      let reason = fallback
      if (failure.data?.error_code === 'RESOURCE_BUSY') {
        reason = '分类图已保存，暂时无法统计这期的面积。请稍后点“重试面积统计”，无需重新检测。'
      } else if (failure.kind === 'server') {
        reason = failure.publicReason === undefined
          ? '分类图已保存，系统暂时无法显示这期的面积。无需重新检测，请联系开发人员。'
          : `${failure.publicReason.replace(/[。！]$/, '')}。`
      } else if (failure.kind === 'business' && failure.message !== fallback) {
        reason = `${failure.message.replace(/[。！]$/, '')}。`
      } else if (failure.kind === 'network') {
        reason = `网络连接中断，暂时无法显示这期的面积。网络恢复后，${RETRY_AREA}`
      } else if (failure.kind === 'session-expired') {
        reason = '登录已过期，请重新登录。'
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
    calculateMissing: boolean,
  ): Promise<void> {
    const slot = slots[period]
    const previous = slot.state.value
    const sameResult = 'resultId' in previous && previous.resultId === matched.resultId && previous.identitySha256 === matched.identitySha256
    const previousFacts = sameResult ? slot.facts.value : {}
    slot.facts.value = {
      source: snapshot.source === undefined ? previousFacts.source : snapshot.source,
      artifactCheck: snapshot.artifact_check ?? previousFacts.artifactCheck,
    }
    const values = snapshot.class_area_m2 ?? null
    if (snapshot.area_status === 'SUCCEEDED' && validAreaValues(values)) {
      slot.state.value = { kind: 'ready', ...matched, classAreaM2: values }
      return
    }
    if (sameResult && (previous.kind === 'ready' || previous.kind === 'calculating')) return
    // 当前服务在显式对比任务中补面积，只有旧响应保留前端补算路径。
    if (!calculateMissing || slot.facts.value.artifactCheck !== undefined
      || snapshot.area_status === 'FAILED' || snapshot.area_status === 'SUCCEEDED') {
      slot.state.value = { kind: 'area-failed', ...matched, reason: AREA_UNAVAILABLE }
      return
    }
    await calculateAreas(period, job, matched)
  }

  async function acceptResponse(
    response: ChangeResultDetail | ChangeResultReference,
    job: ActiveJob,
    calculateMissing = true,
  ): Promise<void> {
    if (!current(job)) return
    if (response.request_id !== job.requestId || !responseMatchesInputs(response, job)) {
      pauseQuery(job, MISMATCHED_RESPONSE)
      return
    }
    job.resubmission = undefined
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
        reason: getPublicErrorMessage(response.error_message) ?? '检测未完成，请联系开发人员。',
        reasonCode: response.error_data?.reason_code,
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
      beforeImageName: result.before.source == null ? job.beforeImage.image_name : result.before.source.image.name ?? '未记录名称',
      afterImageName: result.after.source == null ? job.afterImage.image_name : result.after.source.image.name ?? '未记录名称',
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
      acceptAreaSnapshot('before', job, before, result.before, calculateMissing),
      acceptAreaSnapshot('after', job, after, result.after, calculateMissing),
    ])
  }

  async function poll(job: ActiveJob): Promise<void> {
    if (!current(job) || job.polling) return
    job.polling = true
    try {
      const response = await api.getChangeResult(job.requestId)
      if (!current(job)) return
      job.queryFailures = 0
      await acceptResponse(response, job)
    } catch (error) {
      if (!current(job)) return
      const failure = getChangeResultFailure(error, '暂时无法查询检测进度')
      if (failure.notified) return
      if (failure.errorCode === 'CHANGE_RESULT_DELETED' || failure.notAccepted) {
        if (failure.requestId !== job.requestId) {
          pauseQuery(job, MISMATCHED_RESPONSE)
          return
        }
        // 补交结果未知时，同一个编号要能立即再次查询。
        job.polling = false
        await handleSubmissionRejection(job, failure)
        return
      }
      if (failure.taskFailed) {
        if (failure.requestId === undefined || failure.requestId === job.requestId) failJob(job, failure)
        else pauseQuery(job, MISMATCHED_RESPONSE)
        return
      }
      const known = job.lastKnownProgress
      const cause = failure.kind === 'timeout' ? '查询超时。'
        : ['server', 'session-expired'].includes(failure.kind) ? `${failure.reason.replace(/[。！]$/, '')}。` : ''
      const disconnected = failure.kind === 'network'
      job.queryFailures += 1
      const missingWhileUnconfirmed = known === undefined && failure.status === 404
      if ((failure.queryRetryable || missingWhileUnconfirmed) && job.queryFailures <= MAX_QUERY_RETRIES) {
        const delay = POLL_INTERVAL_MS * 2 ** (job.queryFailures - 1)
        const missing = missingWhileUnconfirmed ? '暂未查到任务，' : ''
        const reason = known === undefined
          ? `${missing}提交结果尚未确认，原任务编号已保留。请保留本页，勿重复提交。`
          : `任务已提交，暂时查不到最新进度。${known}`
        const connection = disconnected ? '请检查网络，' : ''
        change.value = {
          kind: 'confirming',
          requestId: job.requestId,
          phase: 'RECONNECTING',
          reason: `${cause}${reason}${connection}系统将在 ${delay / 1000} 秒后自动查询。`,
        }
        schedulePoll(job, delay)
        return
      }
      let reason: string
      if (failure.status === 404) {
        reason = known === undefined
          ? '暂未查到任务，提交结果尚未确认。自动查询已暂停，原任务编号已保留。请点“继续查询”，不要重新提交。'
          : `任务已提交，暂时查不到记录。自动查询已暂停，请点“继续查询”，无需重新提交。${known}`
      } else if (known === undefined) {
        reason = disconnected
          ? '网络已断开，提交结果尚未确认，自动查询已暂停。原任务编号已保留，网络恢复后请点“继续查询”，不要重新提交。'
          : '提交结果尚未确认，自动查询已暂停。原任务编号已保留，请点“继续查询”，不要重新提交。'
      } else {
        reason = disconnected
          ? `任务已提交，网络中断，进度查询已暂停。网络恢复后请点“继续查询”，无需重新提交。${known}`
          : `任务已提交，进度查询已暂停。请点“继续查询”，无需重新提交。${known}`
      }
      pauseQuery(job, known === undefined ? `${cause}${reason}请保留本页。` : `${cause}${reason}`)
    } finally {
      job.polling = false
    }
  }

  async function selectModel(modelId: number | null): Promise<void> {
    if (modelId === selectedModelId.value) return
    if (modelId !== null && !api.modelCatalog().models.some(model => model.id === modelId)) {
      throw new Error('列表里已找不到这个模型，请重新选择。')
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

  async function refresh(): Promise<void> {
    const previous = change.value
    if (previous.kind !== 'ready' && previous.kind !== 'failed') return refreshChange()
    const job = activeJob
    if (job === null || !current(job) || verification.value === 'checking') return
    verification.value = 'checking'
    try {
      const response = await api.getChangeResult(job.requestId)
      if (!current(job)) return
      const matches = response.request_id === job.requestId && responseMatchesInputs(response, job)
      const sameTerminalResult = previous.kind === 'failed'
        ? response.status === 'FAILED'
        : response.status === 'SUCCEEDED' && 'before' in response && validChangeResult(response, job)
          && response.result_id === previous.result.result_id
          && response.before.result_id === previous.result.before.result_id
          && response.before.identity_sha256 === previous.result.before.identity_sha256
          && response.after.result_id === previous.result.after.result_id
          && response.after.identity_sha256 === previous.result.after.identity_sha256
      if (!matches || !sameTerminalResult) {
        verification.value = 'failed'
        return
      }
      await acceptResponse(response, job, false)
      if (current(job)) verification.value = 'idle'
    } catch (error) {
      if (!current(job)) return
      const failure = getChangeResultFailure(error, '暂时无法核对文件状态')
      if (failure.errorCode === 'CHANGE_RESULT_DELETED' && failure.requestId === job.requestId) {
        verification.value = 'idle'
        rejectSubmission(job, failure.reason, failure.errorCode)
      } else if (previous.kind === 'failed' && failure.taskFailed && failure.requestId === job.requestId) {
        verification.value = 'idle'
        failJob(job, failure)
      } else {
        verification.value = 'failed'
      }
    }
  }

  async function retryAreas(period: ChangePeriod): Promise<void> {
    const state = slots[period].state.value
    if (state.kind !== 'area-failed') return
    const status = slots[period].facts.value.artifactCheck?.status
    if (status !== undefined && status !== 'AVAILABLE') return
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
    verification.value = 'idle'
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
    slots.before.facts.value = {}
    slots.after.facts.value = {}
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
    persist(job, UNCONFIRMED_SUBMISSION)
    return job
  }

  async function detectChange(): Promise<void> {
    if (destroyed || !view.value.canDetectChange) return
    const inputs = currentInputs()
    const model = selectedModel.value
    if (inputs === null || model === undefined) return
    const failed = change.value.kind === 'failed' && change.value.retryable
      && activeJob !== null && sameInputs(activeJob, inputs)
      ? activeJob
      : null
    const job = beginJob(inputs)
    const payload: CreateChangeResultPayload = {
      request_id: job.requestId,
      before_image_id: inputs.beforeImage.id,
      after_image_id: inputs.afterImage.id,
      model_id: inputs.modelId,
    }
    const send = failed === null
      ? () => api.createChangeResult(payload)
      : () => api.retryChangeResult(failed.requestId, { request_id: payload.request_id })
    job.resubmission = { send, versionId: model.version.id }
    await submit(job, send)
  }

  async function handleSubmissionRejection(job: ActiveJob, failure: ReturnType<typeof getChangeResultFailure>): Promise<void> {
    const resubmission = job.resubmission
    if (resubmission !== undefined && failure.canResubmit && failure.errorCode !== 'CHANGE_RESULT_DELETED') {
      const inputs = currentInputs()
      if (inputs !== null && sameInputs(job, inputs) && api.modelCatalog().status === 'ready'
        && selectedModel.value?.version.id === resubmission.versionId) {
        job.resubmission = undefined
        change.value = { kind: 'calculating', requestId: job.requestId }
        await submit(job, resubmission.send)
        return
      }
    }
    const reason = failure.canResubmit ? '本次检测未受理。确认影像和模型后可重新检测' : failure.reason
    rejectSubmission(job, reason, failure.errorCode)
  }

  async function submit(job: ActiveJob, send: SendSubmission): Promise<void> {
    try {
      const response = await send()
      await acceptResponse(response, job)
    } catch (error) {
      if (!current(job)) return
      const failure = getChangeResultFailure(error, '暂时无法提交检测。请检查所选影像和模型后再试。')
      if (failure.notified) return
      if (failure.kind === 'cancelled') {
        pauseQuery(job, UNCONFIRMED_SUBMISSION)
        return
      }
      const needsRequestId = failure.notAccepted || failure.errorCode === 'CHANGE_RESULT_DELETED'
      if ((needsRequestId || failure.requestId !== undefined) && failure.requestId !== job.requestId) {
        pauseQuery(job, MISMATCHED_RESPONSE)
        return
      }
      if (failure.submissionUnconfirmed) {
        const cause = failure.kind === 'network' ? '网络已断开。'
          : failure.kind === 'server' ? `${failure.reason.replace(/[。！]$/, '')}。` : ''
        change.value = {
          kind: 'confirming',
          requestId: job.requestId,
          phase: 'CONFIRMING_SUBMISSION',
          reason: `${cause}正在核对检测任务是否已提交。原任务编号已保留，请暂时留在本页，勿重复提交。`,
        }
        await poll(job)
        return
      }
      if (failure.taskFailed) {
        failJob(job, failure)
        return
      }
      await handleSubmissionRejection(job, failure)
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
        reason: job.lastKnownProgress === undefined ? '正在查询变化分析结果，请暂时留在本页。' : '正在查询变化分析结果…',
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
      requestId: value.requestId,
      modelId: value.modelId,
      beforeImage: value.beforeImage,
      afterImage: value.afterImage,
      lastKnownProgress: value.lastKnownProgress,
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
