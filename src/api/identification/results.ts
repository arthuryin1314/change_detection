import request from '@/utils/http/request'
import { exportResultVector } from '@/api/result/vectorExport'
import type { VectorExportFormat } from '@/types/result/vectorExport'
import type { HistoryDeletionPreview, HistoryDeletionResult } from '@/types/result/historyDeletion'
import type {
  CreateIdentificationResultPayload,
  IdentificationAreaSummary,
  IdentificationHistoryPage,
  IdentificationHistoryDetail,
  IdentificationResultDetail,
  IdentificationResultReference,
  IdentificationResultResolution,
  RenderIdentificationResultParams,
} from '@/types/identification/results'

export function listIdentificationHistory(
  page: number,
  pageSize: number,
): Promise<IdentificationHistoryPage> {
  return request.get<IdentificationHistoryPage>('/identification-results/history', {
    params: { page, page_size: pageSize },
    silentError: true,
  })
}

export function getIdentificationHistory(
  resultId: string,
): Promise<IdentificationHistoryDetail> {
  return request.get<IdentificationHistoryDetail>(`/identification-results/history/${resultId}`, {
    silentError: true,
  })
}

export function previewIdentificationHistoryDeletion(resultIds: string[]): Promise<HistoryDeletionPreview<string>> {
  return request.post<HistoryDeletionPreview<string>>('/identification-results/history/delete-preview', {
    result_ids: resultIds,
  }, { silentError: true, readOnly: true })
}

export function confirmIdentificationHistoryDeletion(token: string): Promise<HistoryDeletionResult<string>> {
  return request.post<HistoryDeletionResult<string>>('/identification-results/history/delete-confirm', {
    confirmation_token: token,
  }, { silentError: true })
}

export function createIdentificationResult(
  data: CreateIdentificationResultPayload,
): Promise<IdentificationResultReference> {
  return request.post<IdentificationResultReference>('/identification-results', data, {
    timeout: 300000,
    silentError: true,
  })
}

export function getIdentificationResult(resultId: string): Promise<IdentificationResultDetail> {
  return request.get<IdentificationResultDetail>(`/identification-results/${resultId}`, {
    silentError: true,
  })
}

export function resolveIdentificationResult(
  imageId: number,
  modelId: number,
): Promise<IdentificationResultResolution> {
  return request.get<IdentificationResultResolution>('/identification-results/resolve', {
    params: { image_id: imageId, model_id: modelId },
    timeout: 300000,
    silentError: true,
  })
}

export function calculateIdentificationResultAreas(
  resultId: string,
  identitySha256: string,
): Promise<IdentificationAreaSummary> {
  return request.post<IdentificationAreaSummary>(`/identification-results/${resultId}/areas`, undefined, {
    params: { identity_sha256: identitySha256 },
    timeout: 300000,
    silentError: true,
  })
}

export function renderIdentificationResult(
  resultId: string,
  render: RenderIdentificationResultParams,
  signal?: AbortSignal,
): Promise<Blob> {
  const params = new URLSearchParams({
    bbox: render.bbox,
    width: String(render.width),
    height: String(render.height),
    srs: render.srs,
  })
  render.classes.forEach(classId => params.append('classes', String(classId)))

  return request.get<Blob>(`/identification-results/${resultId}/render`, {
    params,
    signal,
    responseType: 'blob',
    silentError: true,
    errorSource: 'map',
    fileFormat: 'png',
  })
}

export function exportIdentificationVector(
  resultId: string,
  format: VectorExportFormat,
  signal: AbortSignal,
): Promise<Blob> {
  return exportResultVector(`/identification-results/${resultId}/vector`, format, signal)
}
