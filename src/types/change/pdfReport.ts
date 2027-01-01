import type { AreaUnit } from '@/types/common'

export const pdfReportSources = ['classification_change', 'binary_change'] as const
export const pdfReportStatuses = ['queued', 'running', 'ready', 'failed', 'expired', 'unavailable'] as const
export const pdfReportOperations = ['initial', 'update', 'rebuild', 'retry', 'reexport'] as const

export interface PdfReportQuery {
  source: typeof pdfReportSources[number]
  result_id: string
  unit: AreaUnit
}

export type PdfReportVersionChange =
  | { operation: 'update'; base_export_id: number; materials_revision: string }
  | { operation: 'rebuild'; base_export_id: number }

export type PdfReportRequest = PdfReportQuery & (
  { operation?: never; retry_export_id?: number } | PdfReportVersionChange
)

export interface PdfReportMaterialChange {
  period: 'before' | 'after'
  field: string
  label: string
  before: string | null
  after: string | null
}

export interface PdfReportItem extends PdfReportQuery {
  id: number
  task_id: number
  status: typeof pdfReportStatuses[number]
  phase: string
  progress: number
  reason: string | null
  expires_at: string | null
  generated_at: string | null
  size_bytes: number | null
  material_changes: PdfReportMaterialChange[]
  operation: typeof pdfReportOperations[number]
  base_export_id: number | null
  snapshot_revision: string | null
  materials_revision: string | null
  can_rebuild: boolean
}
