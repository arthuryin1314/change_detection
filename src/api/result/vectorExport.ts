import request from '@/utils/http/request'
import { VECTOR_EXPORT_TIMEOUT_MS } from './vectorExportTimeout'
import type { VectorExportFormat } from '@/types/result/vectorExport'

export function exportResultVector(
  path: string,
  format: VectorExportFormat,
  signal: AbortSignal,
): Promise<Blob> {
  return request.get<Blob>(path, {
    params: { format },
    responseType: 'blob',
    errorSource: 'download',
    fileFormat: format === 'gpkg' ? 'gpkg' : 'zip',
    timeout: VECTOR_EXPORT_TIMEOUT_MS,
    silentError: true,
    signal,
  })
}
