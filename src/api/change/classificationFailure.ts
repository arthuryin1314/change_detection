import { isAxiosError } from 'axios'
import type { ChangePeriodSnapshot } from '@/types/change/classification'
import type { IdentificationArtifactCheck, ResultSourceSnapshot } from '@/types/identification/results'
import { getRequestError, isRecord, readApiErrorEnvelope } from '@/utils/http/apiError'
import { readChangeInputs, readChangeTaskMetadata } from './classificationContract'

const TEMPORARY_REJECTION = 'CHANGE_SUBMISSION_TEMPORARILY_REJECTED'

function readArtifactCheck(value: unknown): IdentificationArtifactCheck | undefined {
  if (!isRecord(value)) return
  const { status, missing } = value
  if (status !== 'AVAILABLE' && status !== 'BUSY' && status !== 'UNVERIFIED' && status !== 'UNREADABLE' && status !== 'MISSING') return
  if (!Array.isArray(missing)) return
  return { status, missing: missing.filter(file => file === 'classes.tif' || file === 'valid_mask.tif') }
}

function readResolutionValue(value: unknown): number | string | null {
  return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value)) ? value : null
}

function readResultSource(value: unknown): ResultSourceSnapshot | null | undefined {
  if (value === null) return null
  if (!isRecord(value) || !isRecord(value.image) || !isRecord(value.model)) return
  const { id: imageId, name: imageName, capture_date: captureDate } = value.image
  const { id: modelId, name: modelName, version } = value.model
  if (typeof imageId !== 'number' || typeof modelId !== 'number'
    || (imageName !== null && typeof imageName !== 'string')
    || (modelName !== null && typeof modelName !== 'string')) return
  return {
    image: {
      id: imageId, name: imageName, capture_date: typeof captureDate === 'string' ? captureDate : null,
      resolution: readResolutionValue(value.image.resolution),
      resolution_x: readResolutionValue(value.image.resolution_x),
      resolution_y: readResolutionValue(value.image.resolution_y),
    },
    model: { id: modelId, name: modelName, version: typeof version === 'string' ? version : undefined },
  }
}

function readPeriod(value: unknown): ChangePeriodSnapshot | undefined {
  if (!isRecord(value)) return
  const { status, task_status, result_id, identity_sha256, source, execution_stage, failure, reason } = value
  const period: ChangePeriodSnapshot = {}
  if (status === 'PENDING' || status === 'PROCESSING' || status === 'SUCCEEDED' || status === 'FAILED' || status === 'TIMEOUT') {
    period.status = status
  }
  if (task_status === 'QUEUED' || task_status === 'RUNNING' || task_status === 'SUCCEEDED' || task_status === 'FAILED' || task_status === 'TIMEOUT') {
    period.task_status = task_status
  }
  if (typeof result_id === 'string') period.result_id = result_id
  if (typeof identity_sha256 === 'string') period.identity_sha256 = identity_sha256
  if (source === 'REUSED' || source === 'CREATED' || source === 'WAITING') period.source = source
  if (execution_stage === 'PREPARING' || execution_stage === 'INFERENCING') period.execution_stage = execution_stage
  if (typeof reason === 'string') period.reason = reason
  const artifactCheck = readArtifactCheck(value.artifact_check)
  if (artifactCheck !== undefined) period.artifact_check = artifactCheck
  const resultSource = readResultSource(value.result_source)
  if (resultSource !== undefined) period.result_source = resultSource
  const { area_status: areaStatus, class_area_m2: areas, classes } = value
  if (areaStatus === 'SUCCEEDED' || areaStatus === 'FAILED' || areaStatus === 'NOT_COMPUTED') period.area_status = areaStatus
  if (Array.isArray(areas) && areas.every(area => typeof area === 'number')) period.class_area_m2 = areas
  if (Array.isArray(classes) && classes.every(item => isRecord(item) && typeof item.id === 'number' && typeof item.name === 'string')) {
    period.classes = classes
  }
  if (failure === null) period.failure = null
  else if (isRecord(failure) && typeof failure.code === 'string' && typeof failure.message === 'string') {
    period.failure = { code: failure.code, message: failure.message }
  }
  return period
}

function readSubmission(
  data: Record<string, unknown>,
  httpStatus: number | undefined,
  envelopeStatus: number | undefined,
): 'rejected' | 'resubmit' | 'unconfirmed' | undefined {
  const { error_code, submission_status, can_resubmit, request_id, status } = data
  if (error_code !== TEMPORARY_REJECTION && submission_status === undefined && can_resubmit === undefined) return
  if (httpStatus === undefined || httpStatus !== envelopeStatus || httpStatus < 400 || httpStatus >= 600
    || submission_status !== 'not_accepted' || typeof request_id !== 'string' || status !== undefined) return 'unconfirmed'
  if (httpStatus === 409 && error_code === TEMPORARY_REJECTION && can_resubmit === true) return 'resubmit'
  if (error_code !== TEMPORARY_REJECTION && can_resubmit === false) return 'rejected'
  return 'unconfirmed'
}

export function getChangeResultFailure(error: unknown, fallback: string) {
  const failure = getRequestError(error, fallback)
  const { kind, data, notified } = failure
  const errorCode = data?.error_code ?? null
  const response = isAxiosError(error) ? error.response : undefined
  const envelope = readApiErrorEnvelope(response?.data)
  const submission = envelope?.data === undefined ? undefined : readSubmission(envelope.data, response?.status, envelope.code)
  const periods = envelope?.data?.periods
  const inputs = readChangeInputs(envelope?.data?.inputs)
  const metadata = envelope?.data === undefined ? undefined : readChangeTaskMetadata(envelope.data)
  const invalidReceipt = envelope?.data !== undefined
    && (metadata === undefined || (envelope.data.inputs !== undefined && inputs === undefined))
  const taskFailed = !invalidReceipt && data?.status === 'FAILED' && submission !== 'unconfirmed'
  const transient = ['network', 'timeout', 'server', 'gateway', 'invalid-response'].includes(kind)
  const rejected = ['CHANGE_DETECTION_DISABLED', 'INFERENCE_UNAVAILABLE', 'RESOURCE_BUSY'].includes(errorCode ?? '')
  const notAccepted = !invalidReceipt && kind === 'business' && (submission === 'resubmit' || submission === 'rejected')
  return {
    reason: failure.message,
    reasonCode: data?.reason_code,
    kind,
    notified,
    errorCode,
    retryable: data?.retryable === true,
    periods: isRecord(periods) ? { before: readPeriod(periods.before), after: readPeriod(periods.after) } : undefined,
    status: failure.status ?? null,
    taskFailed,
    inputs,
    metadata,
    requestId: data?.request_id,
    queryRetryable: transient || invalidReceipt || submission === 'unconfirmed',
    submissionUnconfirmed: !taskFailed && !rejected && !notAccepted
      && (transient || invalidReceipt || kind === 'unknown' || submission === 'unconfirmed'),
    notAccepted,
    canResubmit: notAccepted && submission === 'resubmit',
  }
}
