import { computed, shallowRef, type ComputedRef, type ShallowRef } from 'vue'
import { getChangeResultFailure } from '@/api/change/classificationFailure'
import { readContentVersion } from '@/api/change/classificationContract'
import type { ProductionCatalog, ProductionModel } from '@/types/model/productionCatalog'
import type {
  ChangePeriodSnapshot,
  ChangeModelSelection,
  ChangeResultDetail,
  ChangeResultErrorData,
  ChangeResultInputs,
  ChangeResultModel,
  ChangeResultReference,
  ChangeResultSnapshot,
  ChangeTaskMetadata,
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
import { canPreviewChangeReport, describeChangePeriods, PERIOD_CLASSIFICATION_READY, type ChangePeriodFeedback } from '@/utils/change/classificationProgress'

import {
  changeSessionStorage,
  type ChangeInputs,
  type ChangeProgress,
  type ChangeSessionStorage,
  type PendingSubmission,
} from './changeSessionStorage'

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
  | ({ kind: 'stopping' | 'stopped'; message: string } & Selection)
  | ({ kind: 'prepared'; resultId: string; identitySha256: string } & Selection)
  | ({ kind: 'failed'; reason: string } & Selection)
  | ({ kind: 'calculating' } & MatchedResult)
  | ({ kind: 'area-failed'; reason: string } & MatchedResult)
  | ({ kind: 'ready'; classAreaM2: number[] } & MatchedResult)

export type ChangeMatrixState =
  | { kind: 'idle' }
  | { kind: 'calculating'; requestId: string }
  | {
    kind: 'confirming' | 'query-paused'
    requestId: string
    reason?: string
    progress?: ChangeProgress
    result?: ChangeResultDetail
  }
  | { kind: 'rejected' | 'deleted'; requestId: string; reason: string; errorCode: string | null }
  | { kind: 'cancelled'; requestId: string }
  | { kind: 'stopped'; requestId: string; periods: ChangePeriodFeedback; preservesSharedWork: boolean | undefined }
  | {
    kind: 'failed'
    requestId: string
    reason: string
    errorCode: string | null
    retryable: boolean
    periods: ChangePeriodFeedback
  }
  | { kind: 'ready' | 'partial'; requestId: string; result: ChangeResultDetail; periods: ChangePeriodFeedback }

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

export interface ChangeSessionOptions {
  userId?: number
  taskId?: number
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
  selectedVersion: ChangeModelSelection | null
  actualModel: ChangeResultModel | null
  taskId: number | null
  taskAdmission: { taskId: number; processing: boolean } | null
  attemptNo: number | null
  canCancel: boolean
  canStop: boolean
  disposition: ChangeTaskMetadata['disposition']
  currentVersion: ChangeModelSelection | null
  retryUnavailableReason: string | null
  retryFeedback: string | null
  inputUnavailableReason: string | null
  canRetryChange: boolean
  beforeImage: ImageRecord | null
  afterImage: ImageRecord | null
  isLoadingModels: boolean
  modelUnavailable: boolean
  before: ChangePeriodState
  after: ChangePeriodState
  beforeFacts: PeriodFacts
  afterFacts: PeriodFacts
  change: ChangeMatrixState
  queryingChange: boolean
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
  retryChange(): Promise<void>
  refreshChange(): Promise<void>
  resumeChange(requestId: string, inputs: ChangeInputs): Promise<void>
  destroy(): void
}

type PeriodSlot = {
  image: ShallowRef<ImageRecord | null>
  state: ShallowRef<ChangePeriodState>
  facts: ShallowRef<PeriodFacts>
}

type PeriodFacts = { source?: ResultSourceSnapshot | null; artifactCheck?: IdentificationArtifactCheck }

type ActiveJob = ChangeInputs & {
  requestId: string
  taskId?: number
  revision: number
  queryFailures: number
  submitting: boolean
  readOnly?: boolean
  periodSources: Partial<Record<ChangePeriod, string>>
  progress?: ChangeProgress
  matrix?: ChangeResultDetail
  submission?: PendingSubmission
}

const POLL_INTERVAL_MS = 2000
const RESULT_POLL_INTERVAL_MS = 1000
const MAX_UNCONFIRMED_QUERY_RETRIES = 3
const MAX_QUERY_INTERVAL_MS = 30000
const MISMATCHED_RESPONSE = '暂时无法确认这次检测的状态，原任务编号已保留。请点“立即查询”，不用重新提交。'
const UNCONFIRMED_SUBMISSION = '暂时无法确认检测任务是否已提交。原任务编号已保留，请点“立即查询”，不要重新提交。请保留本页。'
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
    && left.beforeImage.content_version === right.beforeImage.content_version
    && left.afterImage.content_version === right.afterImage.content_version
}

function responseMatchesInputs(
  response: ChangeResultReference,
  inputs: ChangeInputs,
): boolean {
  return response.inputs.model_id === inputs.modelId
    && response.inputs.before_image_id === inputs.beforeImage.id
    && response.inputs.after_image_id === inputs.afterImage.id
    && versionsMatch(response.inputs, inputs)
}

function versionsMatch(response: ChangeResultInputs, inputs: ChangeInputs): boolean {
  return (response.before_image_content_version == null || inputs.beforeImage.content_version == null
    || response.before_image_content_version === inputs.beforeImage.content_version)
    && (response.after_image_content_version == null || inputs.afterImage.content_version == null
      || response.after_image_content_version === inputs.afterImage.content_version)
}

function validChangeResult(
  result: ChangeResultDetail,
  inputs: ChangeInputs,
): boolean {
  return responseMatchesInputs(result, inputs)
    && result.before.source_image_id === inputs.beforeImage.id
    && result.after.source_image_id === inputs.afterImage.id
    && (result.before.source == null || result.before.source.image.id === inputs.beforeImage.id)
    && (result.after.source == null || result.after.source.image.id === inputs.afterImage.id)
    && result.periods.before.status === 'SUCCEEDED'
    && result.periods.after.status === 'SUCCEEDED'
    && result.periods.before.result_id === result.before.result_id
    && result.periods.before.identity_sha256 === result.before.identity_sha256
    && result.periods.after.result_id === result.after.result_id
    && result.periods.after.identity_sha256 === result.after.identity_sha256
}

export function createChangeSession(
  api: ChangeSessionApi,
  options: ChangeSessionOptions = {},
): ChangeSession {
  const selectedModelId = shallowRef<number | null>(null)
  const selectedVersion = shallowRef<ChangeModelSelection | null>(null)
  const actualModel = shallowRef<ChangeResultModel | null>(null)
  const disposition = shallowRef<ChangeTaskMetadata['disposition']>()
  const currentModel = shallowRef<ChangeResultModel | null>()
  const retryUnavailableReason = shallowRef<string | null>(null)
  const retryFeedback = shallowRef<string | null>(null)
  const inputUnavailableReason = shallowRef<string | null>(null)
  const change = shallowRef<ChangeMatrixState>({ kind: 'idle' })
  const executionActions = shallowRef<{
    attemptNo: number
    canCancel: boolean
    canStop: boolean
  } | null>(null)
  const verification = shallowRef<ChangeSessionView['verification']>('idle')
  const activeQuery = shallowRef<{ job: ActiveJob } | null>(null)
  const lastSuccessfulReport = shallowRef<ChangeReportReference | null>(null)
  const slots: Record<ChangePeriod, PeriodSlot> = {
    before: createSlot(),
    after: createSlot(),
  }
  const scheduler = options.scheduler || defaultScheduler
  const storage = changeSessionStorage(options.userId, options.taskId, options.storage)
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
  const currentVersion = computed<ChangeModelSelection | null>(() => {
    const serverModel = currentModel.value
    if (['failed', 'cancelled', 'stopped'].includes(change.value.kind) && serverModel !== undefined) {
      return serverModel?.status === 'CURRENT' && serverModel.version_id !== null && serverModel.version !== null
        ? { version_id: serverModel.version_id, version: serverModel.version }
        : null
    }
    const model = selectedModel.value
    return model === undefined || api.modelCatalog().status !== 'ready'
      ? null
      : { version_id: model.version.id, version: model.version.version }
  })
  const canRetryChange = computed(() => {
    const inputs = currentInputs()
    const status = actualModel.value?.status
    return change.value.kind === 'failed' && change.value.retryable
      && activeJob !== null && inputs !== null && sameInputs(activeJob, inputs)
      && retryUnavailableReason.value === null
      && inputUnavailableReason.value === null
      && (status === undefined || status === 'CURRENT' || status === 'RETAINED')
  })

  const view = computed<ChangeSessionView>(() => ({
    models: api.modelCatalog().models,
    selectedModelId: selectedModelId.value,
    selectedVersion: selectedVersion.value,
    actualModel: actualModel.value,
    taskId: activeJob?.taskId ?? null,
    taskAdmission: getTaskAdmission(change.value, activeJob?.taskId),
    attemptNo: executionActions.value?.attemptNo ?? null,
    canCancel: (change.value.kind === 'confirming' || change.value.kind === 'query-paused') && executionActions.value?.canCancel === true,
    canStop: change.value.kind === 'confirming' && executionActions.value?.canStop === true,
    disposition: disposition.value,
    currentVersion: currentVersion.value,
    retryUnavailableReason: retryUnavailableReason.value,
    retryFeedback: retryFeedback.value,
    inputUnavailableReason: inputUnavailableReason.value,
    canRetryChange: canRetryChange.value,
    beforeImage: slots.before.image.value,
    afterImage: slots.after.image.value,
    isLoadingModels: api.modelCatalog().status === 'loading',
    modelUnavailable: api.modelCatalog().status === 'ready' && selectedModelId.value !== null && selectedModel.value === undefined,
    before: slots.before.state.value,
    after: slots.after.state.value,
    beforeFacts: slots.before.facts.value,
    afterFacts: slots.after.facts.value,
    change: change.value,
    queryingChange: activeQuery.value !== null && activeQuery.value.job === activeJob,
    canDetectChange: currentVersion.value !== null && inputUnavailableReason.value === null
      && readContentVersion(slots.before.image.value?.content_version) != null
      && readContentVersion(slots.after.image.value?.content_version) != null
      && currentInputs() !== null && !sameImageSelected.value
      && change.value.kind !== 'calculating' && change.value.kind !== 'confirming'
      && change.value.kind !== 'query-paused',
    sameImageSelected: sameImageSelected.value,
    lastSuccessfulReport: lastSuccessfulReport.value,
    verification: verification.value,
  }))

  function getTaskAdmission(state: ChangeMatrixState, taskId: number | undefined): ChangeSessionView['taskAdmission'] {
    if (taskId === undefined) return null
    switch (state.kind) {
    case 'idle':
    case 'calculating':
    case 'rejected':
    case 'deleted':
      return null
    case 'confirming':
    case 'query-paused':
      if (state.progress === undefined) return null
      return {
        taskId,
        processing: !['SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED', 'STOPPED'].includes(state.progress.phase),
      }
    default:
      return { taskId, processing: false }
    }
  }

  function currentInputs(): ChangeInputs | null {
    const modelId = selectedModelId.value
    const beforeImage = slots.before.image.value
    const afterImage = slots.after.image.value
    if (modelId === null || beforeImage === null || afterImage === null) return null
    return { modelId, beforeImage, afterImage, selectedVersion: selectedVersion.value ?? undefined }
  }

  function current(job: ActiveJob): boolean {
    return !destroyed && activeJob === job && job.revision === revision
  }

  function canPoll(job: ActiveJob): boolean {
    const { kind } = change.value
    return current(job) && (kind === 'calculating' || kind === 'confirming' || kind === 'query-paused')
  }

  function cancelPoll(): void {
    if (pollHandle === undefined) return
    scheduler.clearTimeout(pollHandle)
    pollHandle = undefined
  }

  function persist(job: ActiveJob, pauseReason?: string): void {
    if (options.taskId !== undefined && job.taskId !== undefined && job.taskId !== options.taskId) {
      // The page can now open the other accepted task by its own route.
      storage.remove()
      return
    }
    storage.write({
      requestId: job.requestId,
      taskId: job.taskId,
      model: actualModel.value ?? undefined,
      readOnly: job.readOnly,
      modelConfirmed: selectedModelId.value === job.modelId ? true : undefined,
      modelId: job.modelId,
      beforeImage: job.beforeImage,
      afterImage: job.afterImage,
      selectedVersion: job.selectedVersion,
      pauseReason,
      matrixSaved: job.matrix === undefined ? undefined : true,
      progress: job.progress,
      submission: job.submission,
    })
  }

  function clearForSelectionChange(): void {
    actualModel.value = null
    disposition.value = undefined
    currentModel.value = undefined
    retryUnavailableReason.value = null
    retryFeedback.value = null
    inputUnavailableReason.value = null
    verification.value = 'idle'
    revision += 1
    activeJob = null
    executionActions.value = null
    cancelPoll()
    storage.remove()
    slots.before.state.value = { kind: 'empty' }
    slots.after.state.value = { kind: 'empty' }
    slots.before.facts.value = {}
    slots.after.facts.value = {}
    change.value = { kind: 'idle' }
  }

  function pauseQuery(job: ActiveJob, reason: string): void {
    cancelPoll()
    change.value = { kind: 'query-paused', requestId: job.requestId, reason, progress: job.progress, result: job.matrix }
    persist(job, reason)
  }

  function confirmJobInputs(job: ActiveJob, requestId: string | undefined, inputs?: ChangeResultInputs): boolean {
    if (requestId !== job.requestId || (inputs !== undefined && (
      inputs.before_image_id !== job.beforeImage.id || inputs.after_image_id !== job.afterImage.id
      || (inputs.model_id !== null && inputs.model_id !== job.modelId) || !versionsMatch(inputs, job)
    ))) {
      pauseQuery(job, MISMATCHED_RESPONSE)
      return false
    }
    if (inputs?.model_id === null) {
      selectedModelId.value = null
      clearForSelectionChange()
      change.value = {
        kind: 'rejected', requestId: job.requestId, errorCode: null,
        reason: '原任务使用的旧个人模型已停用。如已保存成果，请到“变化历史”查看。发起新检测前请重新选择模型。',
      }
      return false
    }
    if (inputs !== undefined) selectedModelId.value = job.modelId
    if (inputs?.selected_model_version_id != null) {
      const label = inputs.selected_model_version ?? (job.selectedVersion?.version_id === inputs.selected_model_version_id
        ? job.selectedVersion.version
        : `编号 ${inputs.selected_model_version_id}`)
      job.selectedVersion = { version_id: inputs.selected_model_version_id, version: label }
      selectedVersion.value = job.selectedVersion
    }
    return true
  }

  function acceptTaskMetadata(job: ActiveJob, metadata: ChangeTaskMetadata | undefined): boolean {
    const shared = metadata?.disposition === 'MERGED' || metadata?.disposition === 'REUSED'
    if (metadata?.task_id != null && job.taskId !== undefined && job.taskId !== metadata.task_id
      && (!shared || metadata.canonical_request_id == null)) {
      pauseQuery(job, MISMATCHED_RESPONSE)
      return false
    }
    if (metadata?.model?.id != null && metadata.model.id !== job.modelId) {
      pauseQuery(job, MISMATCHED_RESPONSE)
      return false
    }
    job.taskId = metadata?.task_id ?? job.taskId
    disposition.value = metadata?.disposition
    if (metadata?.model !== undefined) actualModel.value = metadata.model
    currentModel.value = metadata?.current_model
    retryUnavailableReason.value = metadata?.retry_unavailable_reason ?? null
    inputUnavailableReason.value = metadata?.input_unavailable_reason ?? null
    return true
  }

  async function followLatest(job: ActiveJob, metadata: ChangeTaskMetadata | undefined): Promise<boolean> {
    const latest = metadata?.latest_request_id
    if (latest == null || latest === job.requestId || job.taskId === undefined) return false
    const next = beginJob(job, latest, true, undefined, job.taskId)
    change.value = { kind: 'confirming', requestId: latest, reason: '正在查询这项任务的最新尝试。' }
    await poll(next)
    return true
  }

  function rejectSubmission(job: ActiveJob, reason: string, errorCode: string | null): void {
    const deleted = errorCode === 'CHANGE_RESULT_DELETED'
    if (job.matrix !== undefined && lastSuccessfulReport.value?.changeResultId === job.matrix.result_id) {
      lastSuccessfulReport.value = null
    }
    cancelPoll()
    activeJob = null
    storage.remove()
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

  function schedulePoll(job: ActiveJob, delay?: number): void {
    cancelPoll()
    if (!current(job)) return
    const phase = job.progress?.phase
    const interval = delay ?? (phase === 'COMPUTING_MATRIX' || phase === 'GENERATING_ARTIFACTS'
      ? RESULT_POLL_INTERVAL_MS : POLL_INTERVAL_MS)
    pollHandle = scheduler.setTimeout(async () => {
      pollHandle = undefined
      if (change.value.kind === 'ready' || change.value.kind === 'partial') await refresh()
      else await poll(job)
    }, interval)
  }

  function followSavedMapping(job: ActiveJob): void {
    if (change.value.kind === 'partial' && job.matrix?.mapping_can_regenerate === true) schedulePoll(job, 7500)
  }

  function acceptPeriodFeedback(
    job: ActiveJob,
    progress: Record<ChangePeriod, ChangePeriodSnapshot>,
    stopped?: 'STOPPING' | 'STOPPED',
  ): ChangePeriodFeedback {
    const periods = describeChangePeriods(progress, stopped)
    for (const period of ['before', 'after'] as const) {
      if (stopped !== undefined && progress[period].status !== 'SUCCEEDED') continue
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
    stopped?: 'STOPPING' | 'STOPPED',
  ): void {
    const slot = slots[period]
    const previous = slot.state.value
    const selection: Selection = {
      image: period === 'before' ? job.beforeImage : job.afterImage,
      modelId: job.modelId,
    }
    if (stopped !== undefined && progress.status !== 'SUCCEEDED') {
      slot.facts.value = {}
      slot.state.value = {
        ...selection, kind: stopped === 'STOPPING' ? 'stopping' : 'stopped', message: feedback.status,
      }
      return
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
      completedAt?: string | null
    },
  ): void {
    if (!current(job)) return
    if (job.matrix !== undefined) {
      pauseQuery(job, MISMATCHED_RESPONSE)
      return
    }
    job.submitting = false
    job.submission = undefined
    const failureReason = failure.reasonCode === 'INVALID_CHANGE_AREA' ? INVALID_CHANGE_AREA : failure.reason
    cancelPoll()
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
    job.progress = { phase: 'FAILED', periods, failureReason, updatedAt: failure.completedAt ?? job.progress?.updatedAt }
    persist(job)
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
    if (response.inputs === undefined) {
      pauseQuery(job, MISMATCHED_RESPONSE)
      return
    }
    if (!confirmJobInputs(job, response.request_id, response.inputs) || !acceptTaskMetadata(job, response)) return
    if (await followLatest(job, response) || !current(job)) return
    job.submission = undefined
    const previousUpdate = job.progress?.updatedAt
    if (response.status === 'PROCESSING' && (job.progress?.phase === 'STOPPING'
      || previousUpdate !== undefined && Date.parse(response.heartbeat_at) < Date.parse(previousUpdate))) {
      schedulePoll(job)
      return
    }
    if (response.matrix_status === 'READY' || response.status === 'SUCCEEDED') {
      if (!('before' in response) || !validChangeResult(response, job) || (job.matrix !== undefined
        && (response.result_id !== job.matrix.result_id || response.calculated_at !== job.matrix.calculated_at
          || response.before.identity_sha256 !== job.matrix.before.identity_sha256
          || response.after.identity_sha256 !== job.matrix.after.identity_sha256))) {
        pauseQuery(job, MISMATCHED_RESPONSE)
        return
      }
      await acceptSavedMatrix(response, job, calculateMissing)
      return
    }
    if (job.matrix !== undefined) {
      pauseQuery(job, MISMATCHED_RESPONSE)
      return
    }
    if (response.status === 'PROCESSING' || response.status === 'STOPPING' || response.status === 'STOPPED') {
      const stopped = response.status === 'PROCESSING' ? undefined : response.status
      executionActions.value = stopped !== undefined || response.current_attempt_no == null ? null : {
        attemptNo: response.current_attempt_no,
        canCancel: response.can_cancel === true,
        canStop: response.can_stop === true,
      }
      const checking = stopped === undefined && response.checking === true
      const previousPeriods = job.progress?.periods
      const periods = acceptPeriodFeedback(job, response.periods, stopped)
      for (const period of ['before', 'after'] as const) {
        const snapshot = response.periods[period]
        if (checking && previousPeriods !== undefined && snapshot.task_status === undefined
          && snapshot.status !== 'SUCCEEDED') {
          if (snapshot.wait_reason == null) {
            periods[period] = { ...previousPeriods[period], source: periods[period].source }
          }
          continue
        }
        updatePeriodProgress(period, snapshot, job, periods[period], stopped)
      }
      job.submitting = false
      job.progress = { phase: stopped ?? response.phase, updatedAt: response.completed_at ?? response.heartbeat_at, periods }
      if (stopped !== undefined) job.readOnly = true
      if (stopped === 'STOPPED') {
        change.value = {
          kind: 'stopped', requestId: job.requestId, periods, preservesSharedWork: response.stop_preserves_shared_work,
        }
        cancelPoll()
      } else {
        change.value = {
          kind: 'confirming',
          requestId: job.requestId,
          reason: checking ? '正在核对任务状态。' : undefined,
          progress: job.progress,
        }
        schedulePoll(job)
      }
      persist(job)
      return
    }
    if (response.status === 'CANCELLED') {
      job.submitting = false
      job.readOnly = true
      cancelPoll()
      slots.before.state.value = { kind: 'empty' }
      slots.after.state.value = { kind: 'empty' }
      change.value = { kind: 'cancelled', requestId: job.requestId }
      job.progress = { phase: 'CANCELLED', updatedAt: response.completed_at ?? response.heartbeat_at }
      persist(job)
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
        completedAt: response.completed_at,
      })
    }
  }

  async function acceptSavedMatrix(result: ChangeResultDetail, job: ActiveJob, calculateMissing: boolean): Promise<void> {
    job.submitting = false
    job.matrix = result
    executionActions.value = null
    const periods = acceptPeriodFeedback(job, result.periods)
    const processing = result.status === 'PROCESSING'
    const reportAvailable = result.status === 'SUCCEEDED' && canPreviewChangeReport(result.mapping_status)
    job.progress = {
      phase: processing ? result.phase : reportAvailable ? 'SUCCEEDED' : 'PARTIAL',
      updatedAt: result.completed_at ?? result.heartbeat_at,
      periods,
    }
    job.readOnly = true
    if (processing) {
      change.value = { kind: 'confirming', requestId: job.requestId, progress: job.progress, result }
      schedulePoll(job)
    } else {
      cancelPoll()
      change.value = { kind: reportAvailable ? 'ready' : 'partial', requestId: job.requestId, result, periods }
      followSavedMapping(job)
    }
    persist(job)
    if (reportAvailable) {
      lastSuccessfulReport.value = {
        changeResultId: result.result_id,
        beforeImageName: result.before.source == null ? job.beforeImage.image_name : result.before.source.image.name ?? '未记录名称',
        afterImageName: result.after.source == null ? job.afterImage.image_name : result.after.source.image.name ?? '未记录名称',
        detectedAt: result.calculated_at,
      }
    } else if (lastSuccessfulReport.value?.changeResultId === result.result_id) {
      lastSuccessfulReport.value = null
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
      acceptAreaSnapshot('before', job, before, result.before, calculateMissing && result.matrix_status === undefined),
      acceptAreaSnapshot('after', job, after, result.after, calculateMissing && result.matrix_status === undefined),
    ])
  }

  async function poll(job: ActiveJob): Promise<void> {
    if (!canPoll(job) || activeQuery.value?.job === job) return
    const query = { job }
    activeQuery.value = query
    try {
      const response = await api.getChangeResult(job.requestId)
      if (!canPoll(job)) return
      job.queryFailures = 0
      await acceptResponse(response, job, !job.readOnly)
    } catch (error) {
      if (!canPoll(job)) return
      const failure = getChangeResultFailure(error, '暂时无法查询检测进度')
      if (failure.notified) return
      if (failure.errorCode === 'CHANGE_RESULT_DELETED' || failure.notAccepted) {
        if (failure.notAccepted && job.submitting) return
        if (failure.requestId !== job.requestId || (failure.notAccepted && job.progress !== undefined)) {
          pauseQuery(job, MISMATCHED_RESPONSE)
          return
        }
        // 补交结果未知时，同一个编号要能立即再次查询。
        activeQuery.value = null
        await handleSubmissionRejection(job, failure)
        return
      }
      if (job.matrix !== undefined && (failure.status === 403 || failure.status === 404)) {
        rejectSubmission(job, failure.reason, failure.errorCode)
        return
      }
      if (failure.taskFailed) {
        if (confirmJobInputs(job, failure.requestId, failure.inputs)
          && acceptTaskMetadata(job, failure.metadata) && !await followLatest(job, failure.metadata)) failJob(job, failure)
        return
      }
      if (job.submitting) return
      const accepted = job.progress !== undefined
      const cause = failure.kind === 'timeout' ? '查询超时。'
        : ['server', 'session-expired'].includes(failure.kind) ? `${failure.reason.replace(/[。！]$/, '')}。` : ''
      const disconnected = failure.kind === 'network'
      job.queryFailures += 1
      const missing = failure.status === 404 ? '暂未查到任务，' : ''
      if ((failure.queryRetryable || missing !== '')
        && (accepted || job.queryFailures <= MAX_UNCONFIRMED_QUERY_RETRIES)) {
        const delay = Math.min(MAX_QUERY_INTERVAL_MS, POLL_INTERVAL_MS * 2 ** (job.queryFailures - 1))
        const reason = accepted
          ? '暂时无法获取最新进度，正在核对任务状态。'
          : `${missing}提交结果尚未确认，原任务编号已保留。请保留本页，勿重复提交。`
        const connection = disconnected ? '请检查网络。' : ''
        change.value = {
          kind: 'confirming',
          requestId: job.requestId,
          reason: `${cause}${reason}${connection}系统将在 ${delay / 1000} 秒后自动查询。`,
          progress: job.progress,
          result: job.matrix,
        }
        schedulePoll(job, delay)
        return
      }
      let reason: string
      if (failure.status === 404) {
        reason = '暂未查到任务，提交结果尚未确认。自动查询已暂停，原任务编号已保留。请点“立即查询”，不要重新提交。'
      } else if (accepted) {
        reason = '任务已提交，进度查询已暂停。请点“立即查询”，无需重新提交。'
      } else {
        reason = disconnected
          ? '网络已断开，提交结果尚未确认，自动查询已暂停。原任务编号已保留，网络恢复后请点“立即查询”，不要重新提交。'
          : '提交结果尚未确认，自动查询已暂停。原任务编号已保留，请点“立即查询”，不要重新提交。'
      }
      pauseQuery(job, accepted ? `${cause}${reason}` : `${cause}${reason}请保留本页。`)
    } finally {
      if (activeQuery.value === query) activeQuery.value = null
    }
  }

  async function selectModel(modelId: number | null): Promise<void> {
    if (modelId === selectedModelId.value) return
    const model = api.modelCatalog().models.find(item => item.id === modelId)
    if (modelId !== null && model === undefined) {
      throw new Error('列表里已找不到这个模型，请重新选择。')
    }
    clearForSelectionChange()
    selectedModelId.value = modelId
    selectedVersion.value = model === undefined ? null : { version_id: model.version.id, version: model.version.version }
  }

  async function selectImage(
    period: ChangePeriod,
    image: ImageRecord | null,
  ): Promise<void> {
    const chosen = slots[period].image.value
    if (image?.id === chosen?.id && image?.content_version === chosen?.content_version
      && inputUnavailableReason.value === null) return
    clearForSelectionChange()
    slots[period].image.value = image
  }

  function updateSelectedImage(period: ChangePeriod, image: ImageRecord | null): void {
    slots[period].image.value = image
  }

  async function refresh(): Promise<void> {
    const previous = change.value
    if (previous.kind !== 'ready' && previous.kind !== 'partial' && previous.kind !== 'failed') return refreshChange()
    const job = activeJob
    if (job === null || !current(job) || verification.value === 'checking') return
    verification.value = 'checking'
    try {
      const response = await api.getChangeResult(job.requestId)
      if (!current(job)) return
      const matches = response.request_id === job.requestId && responseMatchesInputs(response, job)
      const sameTerminalResult = previous.kind === 'failed'
        ? response.status === 'FAILED' || job.taskId !== undefined
        : (response.matrix_status === 'READY' || response.status === 'SUCCEEDED') && 'before' in response
          && validChangeResult(response, job)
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
      } else if (job.matrix !== undefined && (failure.status === 403 || failure.status === 404)) {
        verification.value = 'idle'
        rejectSubmission(job, failure.reason, failure.errorCode)
      } else if (previous.kind === 'failed' && failure.taskFailed && failure.requestId === job.requestId) {
        verification.value = 'idle'
        if (confirmJobInputs(job, failure.requestId, failure.inputs)
          && acceptTaskMetadata(job, failure.metadata) && !await followLatest(job, failure.metadata)) failJob(job, failure)
      } else {
        verification.value = 'failed'
      }
    } finally {
      if (current(job) && pollHandle === undefined) followSavedMapping(job)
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

  function beginJob(
    inputs: ChangeInputs,
    requestId: string = globalThis.crypto.randomUUID(),
    readOnly?: boolean,
    submission?: PendingSubmission,
    taskId?: number,
  ): ActiveJob {
    actualModel.value = null
    disposition.value = undefined
    currentModel.value = undefined
    retryUnavailableReason.value = null
    inputUnavailableReason.value = null
    verification.value = 'idle'
    executionActions.value = null
    revision += 1
    cancelPoll()
    const job: ActiveJob = {
      modelId: inputs.modelId,
      beforeImage: inputs.beforeImage,
      afterImage: inputs.afterImage,
      selectedVersion: inputs.selectedVersion,
      requestId,
      taskId,
      readOnly,
      submission,
      revision,
      queryFailures: 0,
      submitting: false,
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
    persist(job)
    return job
  }

  async function resumeChange(requestId: string, inputs: ChangeInputs): Promise<void> {
    if (destroyed) return
    // The task link can still refer to the original attempt while a newer operation awaits a receipt.
    if (options.taskId !== undefined && activeJob !== null) {
      await refresh()
      return
    }
    if (activeJob?.requestId === requestId && sameInputs(activeJob, inputs)) {
      activeJob.readOnly = true
      await refreshChange()
      return
    }
    selectedModelId.value = inputs.modelId
    selectedVersion.value = inputs.selectedVersion ?? null
    slots.before.image.value = inputs.beforeImage
    slots.after.image.value = inputs.afterImage
    lastSuccessfulReport.value = null
    const job = beginJob(inputs, requestId, true, undefined, options.taskId)
    change.value = { kind: 'confirming', requestId, reason: '正在核对原任务状态。' }
    await poll(job)
  }

  async function detectChange(): Promise<void> {
    if (destroyed || !view.value.canDetectChange) return
    const inputs = currentInputs()
    const current = currentVersion.value
    if (inputs === null || current === null) return
    const version = ['failed', 'cancelled', 'stopped'].includes(change.value.kind) || inputs.selectedVersion === undefined
      ? current
      : inputs.selectedVersion
    retryFeedback.value = null
    selectedVersion.value = version
    const job = beginJob({ ...inputs, selectedVersion: version }, undefined, false, {})
    await submit(job)
  }

  async function retryChange(): Promise<void> {
    const failed = activeJob
    if (failed === null || !current(failed) || !canRetryChange.value) return
    retryFeedback.value = null
    const job = beginJob(failed, undefined, false, { retryOf: failed.requestId }, failed.taskId)
    await submit(job)
  }

  async function handleSubmissionRejection(job: ActiveJob, failure: ReturnType<typeof getChangeResultFailure>): Promise<void> {
    const submission = job.submission
    if (submission !== undefined && submission.resubmitted !== true && failure.canResubmit) {
      const inputs = currentInputs()
      const sameVersion = submission.retryOf !== undefined || (job.selectedVersion !== undefined
        && readContentVersion(job.beforeImage.content_version) != null
        && readContentVersion(job.afterImage.content_version) != null
        && api.modelCatalog().status === 'ready' && selectedModel.value?.version.id === job.selectedVersion.version_id)
      if (inputs !== null && sameInputs(job, inputs) && sameVersion) {
        submission.resubmitted = true
        change.value = { kind: 'calculating', requestId: job.requestId }
        persist(job)
        await submit(job)
        return
      }
    }
    const reason = failure.canResubmit ? '本次检测未受理。确认影像和模型后可重新检测' : failure.reason
    if (submission?.retryOf !== undefined && failure.errorCode !== 'CHANGE_RESULT_DELETED') {
      retryFeedback.value = reason
      const previous = beginJob(job, submission.retryOf, true, undefined, job.taskId)
      change.value = {
        kind: 'confirming', requestId: previous.requestId, reason: '正在查询原失败任务。',
      }
      await poll(previous)
      return
    }
    rejectSubmission(job, reason, failure.errorCode)
  }

  async function submit(job: ActiveJob): Promise<void> {
    job.submitting = true
    try {
      const requestId = job.requestId
      const original = job.submission?.retryOf
      const response = original === undefined
        ? await api.createChangeResult({
          request_id: requestId,
          before_image_id: job.beforeImage.id,
          after_image_id: job.afterImage.id,
          model_id: job.modelId,
          ...(job.beforeImage.content_version == null ? {} : { before_image_content_version: job.beforeImage.content_version }),
          ...(job.afterImage.content_version == null ? {} : { after_image_content_version: job.afterImage.content_version }),
          selected_model_version_id: job.selectedVersion?.version_id,
          selected_model_version: job.selectedVersion?.version,
        })
        : await api.retryChangeResult(original, { request_id: requestId })
      if (!current(job) || !job.submitting) return
      await acceptResponse(response, job)
      job.submitting = false
    } catch (error) {
      if (!current(job) || !job.submitting) return
      job.submitting = false
      const failure = getChangeResultFailure(error, '暂时无法提交检测。请检查所选影像和模型后再试。')
      if (failure.notified) return
      if (failure.kind === 'cancelled') {
        pauseQuery(job, UNCONFIRMED_SUBMISSION)
        return
      }
      const needsRequestId = failure.taskFailed || failure.notAccepted || failure.errorCode === 'CHANGE_RESULT_DELETED'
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
          reason: `${cause}正在核对检测任务是否已提交。原任务编号已保留，请暂时留在本页，勿重复提交。`,
        }
        await poll(job)
        return
      }
      if (failure.taskFailed) {
        if (confirmJobInputs(job, failure.requestId, failure.inputs)
          && acceptTaskMetadata(job, failure.metadata) && !await followLatest(job, failure.metadata)) failJob(job, failure)
        return
      }
      await handleSubmissionRejection(job, failure)
    }
  }

  async function refreshChange(): Promise<void> {
    const job = activeJob
    if (job === null || !canPoll(job) || activeQuery.value?.job === job) return
    cancelPoll()
    if (change.value.kind === 'query-paused') {
      job.queryFailures = 0
      change.value = {
        kind: 'confirming',
        requestId: job.requestId,
        reason: job.progress === undefined ? '正在查询变化分析结果，请暂时留在本页。' : '正在核对任务状态。',
        progress: job.progress,
        result: job.matrix,
      }
      persist(job)
    }
    await poll(job)
  }

  function destroy(): void {
    destroyed = true
    revision += 1
    cancelPoll()
  }

  function restore(): void {
    const value = storage.read()
    if (value === null) return
    // Older storage kept a number without identifying which model catalog it came from.
    selectedModelId.value = value.modelConfirmed === true ? value.modelId : null
    selectedVersion.value = value.selectedVersion ?? null
    actualModel.value = value.model ?? null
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
      taskId: value.taskId,
      readOnly: value.readOnly,
      modelId: value.modelId,
      beforeImage: value.beforeImage,
      afterImage: value.afterImage,
      selectedVersion: value.selectedVersion,
      submission: value.submission,
      progress: value.progress ?? (value.lastKnownProgress === undefined ? undefined : { phase: 'PROCESSING' }),
      revision,
      queryFailures: 0,
      submitting: false,
      periodSources: {
        before: value.progress?.periods?.before.source,
        after: value.progress?.periods?.after.source,
      },
    }
    activeJob = job
    if (value.pauseReason !== undefined && value.matrixSaved !== true) {
      const reason = value.pauseReason.replaceAll('“继续查询”', '“立即查询”')
      change.value = { kind: 'query-paused', requestId: job.requestId, reason, progress: job.progress }
      return
    }
    change.value = {
      kind: 'confirming',
      requestId: value.requestId,
      reason: value.matrixSaved === true ? '正在查询已保存的变化分析结果。' : '正在核对上次未完成的变化分析。',
      progress: job.progress,
    }
    schedulePoll(job, value.matrixSaved === true ? 0 : POLL_INTERVAL_MS)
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
    retryChange,
    refreshChange,
    resumeChange,
    destroy,
  }
}
