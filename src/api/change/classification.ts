import type { AreaUnit } from '@/types/common'
import { AxiosError, type AxiosRequestConfig } from 'axios'
import request from '@/utils/http/request'
import { getRequestError, isRecord } from '@/utils/http/apiError'
import { heavyTaskHeaders, trackHeavyTask } from '@/api/heavyTask/status'
import type { HistoryDeletionConfirmation, HistoryDeletionResult } from '@/types/result/historyDeletion'
import type { HeavyTaskStatusHandler } from '@/types/heavyTask/status'
import type {
  ChangeHistoryDeletionId,
  ChangeHistoryDeletionPreview,
  ChangeHistoryPage,
  ChangeHistoryDetail,
  ChangeHistoryMode,
  ChangeResultDetail,
  ChangeResultReference,
  CreateChangeResultPayload,
  RetryChangeResultPayload,
  ChangeResultArtifacts,
} from '@/types/change/classification'
import { hasCompleteChangeMatrix, isChangeMappingProgress, isChangeMappingStatus, readChangeInputs, readChangeModel, readChangeTaskMetadata } from './classificationContract'

function readSubmissionReceipt(result: ChangeResultDetail | ChangeResultReference) {
  if (!isRecord(result) || typeof result.request_id !== 'string'
    || !['PROCESSING', 'SUCCEEDED', 'FAILED', 'CANCELLED', 'STOPPING', 'STOPPED'].includes(result.status)
    || !isRecord(result.periods) || !isRecord(result.periods.before) || !isRecord(result.periods.after)) {
    throw new AxiosError('暂时无法读取检测任务回执。', AxiosError.ERR_BAD_RESPONSE)
  }
  const inputs = readChangeInputs(result.inputs)
  const metadata = readChangeTaskMetadata(result)
  if (inputs === undefined || metadata === undefined) {
    throw new AxiosError('暂时无法核对检测任务的输入或版本。', AxiosError.ERR_BAD_RESPONSE)
  }
  if ((result.matrix_status !== undefined && result.matrix_status !== 'READY' && result.matrix_status !== 'NOT_READY')
    || !isChangeMappingProgress(result)
    || ((result.matrix_status === 'READY' || result.status === 'SUCCEEDED') && !hasCompleteChangeMatrix(result, true))) {
    throw new AxiosError('暂时无法读取变化矩阵，请重新查询。', AxiosError.ERR_BAD_RESPONSE)
  }
  return { ...result, inputs, ...metadata }
}

export function listChangeHistory(
  page: number,
  pageSize: number,
  mode: ChangeHistoryMode | null,
): Promise<ChangeHistoryPage> {
  return request.get<ChangeHistoryPage>('/change-results/history/unified', {
    params: { page, page_size: pageSize, mode },
    silentError: true,
  }).then(result => ({
    ...result,
    items: result.items.map(item => {
      if (item.mode !== 'classification') return item
      if (item.mapping_status !== undefined && !isChangeMappingStatus(item.mapping_status)) {
        throw new AxiosError('暂时无法读取变化记录的制图状态。', AxiosError.ERR_BAD_RESPONSE)
      }
      return item.model === undefined ? item : { ...item, model: readChangeModel(item.model) }
    }),
  }))
}

export function getChangeHistory(resultId: number): Promise<ChangeHistoryDetail> {
  return request.get<ChangeHistoryDetail>(`/change-results/history/${resultId}`, {
    silentError: true,
  }).then(result => {
    if (!isRecord(result) || result.result_id !== resultId
      || !isChangeMappingProgress(result)
      || (result.matrix_status === 'READY' && !hasCompleteChangeMatrix(result, false))) {
      throw new AxiosError('暂时无法读取这条变化记录的矩阵，请刷新后重试。', AxiosError.ERR_BAD_RESPONSE)
    }
    return result.model === undefined ? result : { ...result, model: readChangeModel(result.model) }
  })
}

export function previewChangeHistoryDeletion(
  resultIds: ChangeHistoryDeletionId[],
): Promise<ChangeHistoryDeletionPreview> {
  return request.post<ChangeHistoryDeletionPreview>('/change-results/history/delete-preview', {
    result_ids: resultIds,
  }, { silentError: true, readOnly: true }).then(result => {
    const counts = [
      result.binary_repairs_to_stop, result.binary_rasters_to_delete,
      result.pdf_reports_to_delete, result.pdf_reports_to_stop,
      result.change_zips_to_delete, result.change_zips_to_stop,
    ]
    if (counts.some(count => count !== undefined && (!Number.isSafeInteger(count) || count < 0))) {
      throw new AxiosError('暂时无法核对删除影响范围。', AxiosError.ERR_BAD_RESPONSE)
    }
    return result
  })
}

export async function confirmChangeHistoryDeletion(token: string): Promise<HistoryDeletionConfirmation<ChangeHistoryDeletionId>> {
  try {
    return await request.post<HistoryDeletionResult<ChangeHistoryDeletionId>>('/change-results/history/delete-confirm', {
      confirmation_token: token,
    }, { silentError: true })
  } catch (error) {
    const failure = getRequestError(error)
    if (failure.status === 409 && (failure.data?.error_code === 'BINARY_REPAIR_DELETE_PREVIEW_CHANGED'
      || failure.data?.error_code === 'PDF_REPORT_DELETE_PREVIEW_CHANGED'
      || failure.data?.error_code === 'CHANGE_ZIP_DELETE_PREVIEW_CHANGED')) return { previewChanged: true }
    throw error
  }
}

export function createChangeResult(
  data: CreateChangeResultPayload,
): Promise<ChangeResultDetail | ChangeResultReference> {
  return request.post<ChangeResultDetail | ChangeResultReference>('/change-results', data, {
    timeout: 15000,
    silentError: true,
  }).then(readSubmissionReceipt)
}

export function retryChangeResult(
  requestId: string,
  data: RetryChangeResultPayload,
): Promise<ChangeResultDetail | ChangeResultReference> {
  return request.post<ChangeResultDetail | ChangeResultReference>(
    `/change-results/${requestId}/retry`,
    data,
    {
      timeout: 15000,
      silentError: true,
    },
  ).then(readSubmissionReceipt)
}

export function getChangeResult(
  requestId: string,
): Promise<ChangeResultDetail | ChangeResultReference> {
  return request.get<ChangeResultDetail | ChangeResultReference>(`/change-results/${requestId}`, {
    silentError: true,
  }).then(readSubmissionReceipt)
}

function updateChangeMapping(
  resultId: number,
  action: 'stop' | 'regenerate',
  payload: { expected_mapping_attempt_id: string | null; request_id?: string },
): Promise<ChangeResultDetail> {
  return request.post<ChangeResultDetail | ChangeResultReference>(
    `/change-results/history/${resultId}/mapping/${action}`, payload, { timeout: 15000, silentError: true },
  ).then(readSubmissionReceipt).then(result => {
    if (result.result_id !== resultId || result.matrix_status !== 'READY' || !('before' in result)) {
      throw new AxiosError('暂时无法核对制图操作结果，请查询最新进度。', AxiosError.ERR_BAD_RESPONSE)
    }
    return result
  })
}

export function stopChangeMapping(resultId: number, attemptId: string): Promise<ChangeResultDetail> {
  return updateChangeMapping(resultId, 'stop', { expected_mapping_attempt_id: attemptId })
}

export function regenerateChangeMapping(resultId: number, attemptId: string | null, requestId: string): Promise<ChangeResultDetail> {
  return updateChangeMapping(resultId, 'regenerate', { expected_mapping_attempt_id: attemptId, request_id: requestId })
}

export function getChangeReport(
  resultId: number, unit: AreaUnit, signal?: AbortSignal, onStatus?: HeavyTaskStatusHandler,
): Promise<Blob> {
  return trackHeavyTask(taskId => request.get<Blob>(`/change-results/history/${resultId}/report.pdf`, {
    params: { unit },
    headers: heavyTaskHeaders(taskId),
    responseType: 'blob',
    errorSource: 'report-preview',
    fileFormat: 'pdf',
    timeout: 120000,
    signal,
    silentError: true,
  }), onStatus, signal)
}

export function getChangeResultArtifacts(
  requestId: string,
  signal?: AbortSignal,
): Promise<ChangeResultArtifacts | null> {
  return request.get<ChangeResultArtifacts | null>(`/change-results/${requestId}/artifacts`, {
    signal,
    silentError: true,
    errorSource: 'map',
  })
}

function artifactFileConfig(artifactName: string, signal?: AbortSignal): AxiosRequestConfig {
  switch (artifactName) {
  case 'transition.tif':
    return { responseType: 'blob', silentError: true, signal, errorSource: 'download', fileFormat: 'tiff' }
  case 'visualization.png':
    return { responseType: 'blob', silentError: true, signal, errorSource: 'map', fileFormat: 'png' }
  case 'legend.json':
    return { responseType: 'blob', silentError: true, signal, errorSource: 'map', fileFormat: 'legend' }
  default:
    throw new Error('找不到这个结果文件，请重新打开这条结果后再下载')
  }
}

export function getChangeResultArtifact(
  requestId: string,
  artifactName: string,
  signal?: AbortSignal,
): Promise<Blob> {
  return request.get<Blob>(`/change-results/${requestId}/artifacts/${artifactName}`, artifactFileConfig(artifactName, signal))
}

export function getChangeResultDownloadZip(
  requestId: string,
  signal?: AbortSignal,
): Promise<Blob> {
  return request.get<Blob>(`/change-results/${requestId}/download.zip`, {
    responseType: 'blob',
    signal,
    silentError: true,
    errorSource: 'download',
    fileFormat: 'zip',
  })
}

export function getChangeHistoryArtifact(
  resultId: number,
  artifactName: string,
  signal?: AbortSignal,
): Promise<Blob> {
  return request.get<Blob>(`/change-results/history/${resultId}/artifacts/${artifactName}`, artifactFileConfig(artifactName, signal))
}

export function getChangeHistoryDownloadZip(
  resultId: number,
  signal?: AbortSignal,
): Promise<Blob> {
  return request.get<Blob>(`/change-results/history/${resultId}/download.zip`, {
    responseType: 'blob',
    signal,
    silentError: true,
    errorSource: 'download',
    fileFormat: 'zip',
  })
}
