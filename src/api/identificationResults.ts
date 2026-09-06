import request from '@/utils/request'
import type {
  CreateIdentificationResultPayload,
  IdentificationResultDetail,
  IdentificationResultReference,
  RenderIdentificationResultParams,
} from '@/types/identificationResult'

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

export function renderIdentificationResult(
  resultId: string,
  render: RenderIdentificationResultParams,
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
    responseType: 'blob',
    silentError: true,
  })
}
