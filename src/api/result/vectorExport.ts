import { isAxiosError } from 'axios'
import request from '@/utils/http/request'
import { VECTOR_EXPORT_TIMEOUT_MS } from './vectorExportTimeout'
import type { VectorExportFormat } from '@/types/result/vectorExport'

export async function exportResultVector(
  path: string,
  format: VectorExportFormat,
  signal: AbortSignal,
): Promise<Blob> {
  try {
    return await request.get<Blob>(path, {
      params: { format },
      responseType: 'blob',
      timeout: VECTOR_EXPORT_TIMEOUT_MS,
      silentError: true,
      signal,
    })
  } catch (error) {
    if (!isAxiosError(error)) throw error
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT' || error.response?.status === 504) {
      throw new Error('矢量导出超时，大图处理可能仍在进行，请稍后重试。', { cause: error })
    }
    if (error.response?.data instanceof Blob) {
      try {
        error.response.data = JSON.parse(await error.response.data.text())
      } catch {
        // A proxy error may carry HTML instead of the API's JSON error body.
      }
    }
    throw error
  }
}
