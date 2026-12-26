import type { AreaUnit } from '@/types/common'
import type { AxiosRequestConfig } from 'axios'
import request from '@/utils/http/request'
import { heavyTaskHeaders, trackHeavyTask } from '@/api/heavyTask/status'
import { exportResultVector } from '@/api/result/vectorExport'
import type { VectorExportFormat } from '@/types/result/vectorExport'
import type { HistoryDeletionPreview, HistoryDeletionResult } from '@/types/result/historyDeletion'
import type { HeavyTaskStatusHandler } from '@/types/heavyTask/status'
import type {
  ChangeHistoryDeletionId,
  ChangeHistoryPage,
  ChangeHistoryDetail,
  ChangeHistoryMode,
  ChangeResultDetail,
  ChangeResultReference,
  CreateChangeResultPayload,
  RetryChangeResultPayload,
  ChangeResultArtifacts,
} from '@/types/change/classification'

export function listChangeHistory(
  page: number,
  pageSize: number,
  mode: ChangeHistoryMode | null,
): Promise<ChangeHistoryPage> {
  return request.get<ChangeHistoryPage>('/change-results/history/unified', {
    params: { page, page_size: pageSize, mode },
    silentError: true,
  })
}

export function getChangeHistory(resultId: number): Promise<ChangeHistoryDetail> {
  return request.get<ChangeHistoryDetail>(`/change-results/history/${resultId}`, {
    silentError: true,
  })
}

export function previewChangeHistoryDeletion(
  resultIds: ChangeHistoryDeletionId[],
): Promise<HistoryDeletionPreview<ChangeHistoryDeletionId>> {
  return request.post<HistoryDeletionPreview<ChangeHistoryDeletionId>>('/change-results/history/delete-preview', {
    result_ids: resultIds,
  }, { silentError: true, readOnly: true })
}

export function confirmChangeHistoryDeletion(token: string): Promise<HistoryDeletionResult<ChangeHistoryDeletionId>> {
  return request.post<HistoryDeletionResult<ChangeHistoryDeletionId>>('/change-results/history/delete-confirm', {
    confirmation_token: token,
  }, { silentError: true })
}

export function exportClassificationChangeVector(
  resultId: number,
  format: VectorExportFormat,
  signal: AbortSignal,
): Promise<Blob> {
  return exportResultVector(`/change-results/history/${resultId}/vector`, format, signal)
}

export function createChangeResult(
  data: CreateChangeResultPayload,
): Promise<ChangeResultDetail | ChangeResultReference> {
  return request.post<ChangeResultDetail | ChangeResultReference>('/change-results', data, {
    timeout: 15000,
    silentError: true,
  })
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
  )
}

export function getChangeResult(
  requestId: string,
): Promise<ChangeResultDetail | ChangeResultReference> {
  return request.get<ChangeResultDetail | ChangeResultReference>(`/change-results/${requestId}`, {
    silentError: true,
  })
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
