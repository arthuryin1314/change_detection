export const vectorExportFormats = ['gpkg', 'shp'] as const
export const vectorExportSources = ['identification', 'classification_change', 'binary_change'] as const
export const vectorExportStatuses = ['queued', 'running', 'ready', 'failed', 'expired', 'unavailable'] as const

export type VectorExportFormat = typeof vectorExportFormats[number]
export type VectorExportSource = typeof vectorExportSources[number]
export type VectorExportStatus = typeof vectorExportStatuses[number]

export interface VectorExportRequest {
  source: VectorExportSource
  result_id: string
  format: VectorExportFormat
}

export interface VectorExportItem extends VectorExportRequest {
  id: number
  status: VectorExportStatus
  expires_at: string | null
  size_bytes: number | null
  reason: string | null
}
