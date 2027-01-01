import { changeMappingStages, changeMappingStatuses, type ChangeMappingProgress, type ChangeMappingStatus, type ChangeResultInputs, type ChangeResultModel, type ChangeTaskMetadata } from '@/types/change/classification'
import { getPublicErrorMessage, isRecord } from '@/utils/http/apiError'
import { isImageContentVersion } from '@/utils/image/selection'

function readId(value: unknown): number | null | undefined {
  if (value === null) return null
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return value
}

function readNullableText(value: unknown): string | null | undefined {
  return value === null || typeof value === 'string' ? value : undefined
}

function readRequestId(value: unknown): string | null | undefined {
  if (value === null) return null
  if (typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) return value
}

export function readContentVersion(value: unknown): string | null | undefined {
  if (value === null) return null
  if (isImageContentVersion(value)) return value
}

export function isChangeMappingStatus(value: unknown): value is ChangeMappingStatus {
  return changeMappingStatuses.some(status => status === value)
}

export function isChangeMappingProgress(value: Record<string, unknown>): value is Record<string, unknown> & ChangeMappingProgress {
  return (value.mapping_status == null || isChangeMappingStatus(value.mapping_status))
    && (value.mapping_stage == null || changeMappingStages.some(stage => stage === value.mapping_stage))
    && (value.mapping_attempt_id === undefined || readRequestId(value.mapping_attempt_id) !== undefined)
    && (value.mapping_can_stop == null || typeof value.mapping_can_stop === 'boolean')
    && (value.mapping_can_regenerate == null || typeof value.mapping_can_regenerate === 'boolean')
    && (value.mapping_message === undefined || readNullableText(value.mapping_message) !== undefined)
    && (value.mapping_can_stop !== true || typeof value.mapping_attempt_id === 'string')
}

export function hasCompleteChangeMatrix(value: Record<string, unknown>, requirePeriodIdentity: boolean): boolean {
  const { before, after, classes, matrix_m2: matrix, common_valid_area_m2: area, calculated_at: calculatedAt } = value
  return isRecord(before) && isRecord(after)
    && (!requirePeriodIdentity || [before, after].every(snapshot => readId(snapshot.source_image_id) != null
      && typeof snapshot.result_id === 'string' && typeof snapshot.identity_sha256 === 'string'))
    && Array.isArray(classes) && classes.length === 6
    && classes.every((item, index) => isRecord(item) && item.id === index && typeof item.name === 'string')
    && Array.isArray(matrix) && matrix.length === 6
    && matrix.every(row => Array.isArray(row) && row.length === 6
      && row.every(cell => typeof cell === 'number' && Number.isFinite(cell) && cell >= 0))
    && typeof area === 'number' && Number.isFinite(area) && area > 0
    && typeof calculatedAt === 'string' && Number.isFinite(Date.parse(calculatedAt))
}

export function readChangeInputs(value: unknown): ChangeResultInputs | undefined {
  if (!isRecord(value)) return
  const before = readId(value.before_image_id)
  const after = readId(value.after_image_id)
  const model = readId(value.model_id)
  if (before == null || after == null || model === undefined) return
  const beforeVersion = readContentVersion(value.before_image_content_version)
  const afterVersion = readContentVersion(value.after_image_content_version)
  const selectedVersion = readId(value.selected_model_version_id)
  const selectedVersionName = readNullableText(value.selected_model_version)
  if ((value.before_image_content_version !== undefined && beforeVersion === undefined)
    || (value.after_image_content_version !== undefined && afterVersion === undefined)
    || (value.selected_model_version_id !== undefined && selectedVersion === undefined)
    || (value.selected_model_version !== undefined && selectedVersionName === undefined)) return
  return {
    before_image_id: before,
    after_image_id: after,
    model_id: model,
    before_image_content_version: beforeVersion,
    after_image_content_version: afterVersion,
    selected_model_version_id: selectedVersion,
    selected_model_version: selectedVersionName,
  }
}

export function readChangeModel(value: unknown): ChangeResultModel | null | undefined {
  if (value === null) return null
  if (!isRecord(value)) return
  const id = readId(value.id)
  const name = readNullableText(value.name)
  const versionId = readId(value.version_id)
  const version = readNullableText(value.version)
  const { status } = value
  if (id === undefined || name === undefined || versionId === undefined || version === undefined
    || (status !== 'CURRENT' && status !== 'RETAINED' && status !== 'OFFLINE'
      && status !== 'UNAVAILABLE' && status !== 'MISSING' && status !== 'LEGACY_UNVERIFIED')) return
  return { id, name, version_id: versionId, version, status }
}

export function readChangeTaskMetadata(value: Record<string, unknown>): ChangeTaskMetadata | undefined {
  const latest = readRequestId(value.latest_request_id)
  const canonical = readRequestId(value.canonical_request_id)
  const taskId = readId(value.task_id)
  const attemptNo = readId(value.current_attempt_no)
  const model = readChangeModel(value.model)
  const current = readChangeModel(value.current_model)
  const reason = readNullableText(value.retry_unavailable_reason)
  const inputReason = readNullableText(value.input_unavailable_reason)
  const { disposition, can_cancel: canCancel, can_stop: canStop, stop_preserves_shared_work: preservesSharedWork } = value
  if ((value.latest_request_id !== undefined && latest === undefined)
    || (value.canonical_request_id !== undefined && canonical === undefined)
    || (value.task_id !== undefined && taskId === undefined)
    || (value.current_attempt_no !== undefined && attemptNo === undefined)
    || (canCancel !== undefined && typeof canCancel !== 'boolean')
    || (canStop !== undefined && typeof canStop !== 'boolean')
    || (preservesSharedWork !== undefined && typeof preservesSharedWork !== 'boolean')
    || (value.model !== undefined && model === undefined)
    || (value.current_model !== undefined && current === undefined)
    || (value.retry_unavailable_reason !== undefined && reason === undefined)
    || (value.input_unavailable_reason !== undefined && inputReason === undefined)
    || (disposition !== undefined && disposition !== 'ACCEPTED' && disposition !== 'MERGED' && disposition !== 'REUSED')) return
  return {
    latest_request_id: latest, canonical_request_id: canonical, task_id: taskId, model, current_model: current, disposition,
    current_attempt_no: attemptNo, can_cancel: canCancel,
    can_stop: canStop, stop_preserves_shared_work: preservesSharedWork,
    retry_unavailable_reason: reason === null ? null : getPublicErrorMessage(reason),
    input_unavailable_reason: inputReason === null ? null : getPublicErrorMessage(inputReason),
  }
}
