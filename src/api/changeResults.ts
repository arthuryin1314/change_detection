import request from '@/utils/request'
import type {
  ChangeResultDetail,
  ChangeResultReference,
  CreateChangeResultPayload,
} from '@/types/changeResult'

export function createChangeResult(
  data: CreateChangeResultPayload,
): Promise<ChangeResultDetail | ChangeResultReference> {
  return request.post<ChangeResultDetail | ChangeResultReference>('/change-results', data, {
    timeout: 300000,
    silentError: true,
  })
}

export function getChangeResult(
  requestId: string,
): Promise<ChangeResultDetail | ChangeResultReference> {
  return request.get<ChangeResultDetail | ChangeResultReference>(`/change-results/${requestId}`, {
    silentError: true,
  })
}
