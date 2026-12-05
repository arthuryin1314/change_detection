import { isAxiosError } from 'axios'
import request from '@/utils/request'

export type VectorExportFormat = 'gpkg' | 'shp'

export async function exportResultVector(
  path: string,
  format: VectorExportFormat,
  signal: AbortSignal,
): Promise<Blob> {
  try {
    return await request.get<Blob>(path, {
      params: { format },
      responseType: 'blob',
      timeout: 300000,
      silentError: true,
      signal,
    })
  } catch (error) {
    if (isAxiosError(error) && error.response !== undefined && error.response.data instanceof Blob) {
      try {
        error.response.data = JSON.parse(await error.response.data.text())
      } catch {
        // A proxy error may carry HTML instead of the API's JSON error body.
      }
    }
    throw error
  }
}
