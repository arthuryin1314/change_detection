import type { AreaUnit } from '@/types/common'

export const pdfReportSources = ['classification_change', 'binary_change'] as const
export const pdfReportStatuses = ['queued', 'running', 'ready', 'failed', 'expired', 'unavailable'] as const

export interface PdfReportQuery {
  source: typeof pdfReportSources[number]
  result_id: string
  unit: AreaUnit
}

export interface PdfReportRequest extends PdfReportQuery {
  retry_export_id?: number
}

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
}
