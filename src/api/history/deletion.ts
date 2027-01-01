import { AxiosError, isAxiosError } from 'axios'
import type { HistoryDeletionConfirmation, HistoryDeletionExclusion, HistoryDeletionImpact, HistoryDeletionPreview } from '@/types/result/historyDeletion'
import { pdfReportOperations } from '@/types/change/pdfReport'
import { isRecord, readApiErrorEnvelope } from '@/utils/http/apiError'
import request from '@/utils/http/request'

type DeletionId = string | number
type IdCheck<Id extends DeletionId> = (value: unknown) => value is Id

function matches(value: unknown, choices: readonly string[]): boolean {
  return typeof value === 'string' && choices.includes(value)
}

function validExclusions<Id extends DeletionId>(value: unknown, validId: IdCheck<Id>): value is HistoryDeletionExclusion<Id>[] {
  return Array.isArray(value) && value.every(item => isRecord(item) && validId(item.result_id)
    && matches(item.reason, ['REFERENCED', 'CANCELLED_TASK', 'STOPPED_TASK', 'NOT_AVAILABLE'])
    && Array.isArray(item.references) && item.references.every(reference => isRecord(reference)
      && Number.isSafeInteger(reference.result_id)
      && [reference.before_image_name, reference.after_image_name].every(
        name => name === null || typeof name === 'string',
      )))
}

function validImpact<Id extends DeletionId>(
  value: unknown, validId: IdCheck<Id>, deletableIds: Id[],
): value is HistoryDeletionImpact<Id> {
  return isRecord(value) && validId(value.result_id) && deletableIds.includes(value.result_id)
    && matches(value.kind, [
      'pdf_report', 'change_zip', 'vector_export', 'binary_repair', 'binary_raster',
      'change_mapping', 'result_artifact', 'original_image', 'classification_source',
    ])
    && matches(value.action, ['delete', 'stop', 'keep'])
    && (value.id == null || typeof value.id === 'string' || Number.isSafeInteger(value.id))
    && (value.task_id == null || Number.isSafeInteger(value.task_id))
    && (value.unit == null || matches(value.unit, ['ha', 'm2', 'km2']))
    && (value.format == null || matches(value.format, ['gpkg', 'shp']))
    && (value.operation == null || matches(value.operation, pdfReportOperations))
    && [value.status, value.name].every(text => text == null || typeof text === 'string')
    && [value.created_at, value.generated_at].every(
      date => date == null || typeof date === 'string' && Number.isFinite(Date.parse(date)),
    )
}

export function readHistoryDeletionPreview<Id extends DeletionId>(
  value: unknown, validId: IdCheck<Id>, requestedIds: Id[],
): HistoryDeletionPreview<Id> {
  if (!isRecord(value) || !Array.isArray(value.deletable_ids) || !value.deletable_ids.every(validId)
    || !validExclusions(value.excluded, validId)
    || !Array.isArray(value.impacts)) {
    throw new AxiosError('暂时无法核对删除影响范围。', AxiosError.ERR_BAD_RESPONSE)
  }
  const { deletable_ids, excluded, impacts, confirmation_token } = value
  const ids = new Set([...deletable_ids, ...excluded.map(item => item.result_id)])
  const validToken = confirmation_token === null || typeof confirmation_token === 'string' && confirmation_token.length > 0
  if (!validToken || (deletable_ids.length === 0) !== (confirmation_token === null)
    || ids.size !== deletable_ids.length + excluded.length || ids.size !== requestedIds.length
    || !requestedIds.every(id => ids.has(id)) || !impacts.every(impact => validImpact(impact, validId, deletable_ids))) {
    throw new AxiosError('暂时无法核对删除影响范围。', AxiosError.ERR_BAD_RESPONSE)
  }
  return { deletable_ids, excluded, impacts, confirmation_token }
}

export async function confirmHistoryDeletion<Id extends DeletionId>(
  url: string, token: string, validId: IdCheck<Id>, requestedIds: Id[],
): Promise<HistoryDeletionConfirmation<Id>> {
  try {
    const result = await request.post<unknown>(url, { confirmation_token: token }, { silentError: true })
    if (!isRecord(result) || !Array.isArray(result.deleted_ids) || !result.deleted_ids.every(validId)
      || !validExclusions(result.skipped, validId)) {
      throw new AxiosError('暂时无法核对删除结果。', AxiosError.ERR_BAD_RESPONSE)
    }
    return { deleted_ids: result.deleted_ids, skipped: result.skipped }
  } catch (error) {
    if (!isAxiosError(error) || error.response?.status !== 409) throw error
    const data = readApiErrorEnvelope(error.response.data)?.data
    if (data?.error_code === 'HISTORY_DELETE_PREVIEW_CHANGED') {
      return { previewChanged: true, preview: readHistoryDeletionPreview(data.preview, validId, requestedIds) }
    }
    if (matches(data?.error_code, [
      'BINARY_REPAIR_DELETE_PREVIEW_CHANGED', 'PDF_REPORT_DELETE_PREVIEW_CHANGED', 'CHANGE_ZIP_DELETE_PREVIEW_CHANGED',
    ])) {
      return { previewChanged: true }
    }
    throw error
  }
}
