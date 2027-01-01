import type { AreaUnit } from '@/types/common'
import type { PdfReportItem } from '@/types/change/pdfReport'

export interface HistoryDeletionImpact<Id> {
  result_id: Id
  kind: 'pdf_report' | 'change_zip' | 'vector_export' | 'binary_repair' | 'binary_raster'
    | 'change_mapping' | 'result_artifact' | 'original_image' | 'classification_source'
  action: 'delete' | 'stop' | 'keep'
  id?: string | number | null
  task_id?: number | null
  status?: string | null
  unit?: AreaUnit | null
  operation?: PdfReportItem['operation'] | null
  format?: 'gpkg' | 'shp' | null
  name?: string | null
  created_at?: string | null
  generated_at?: string | null
}

export interface HistoryDeletionExclusion<Id> {
  result_id: Id
  reason: 'REFERENCED' | 'CANCELLED_TASK' | 'STOPPED_TASK' | 'NOT_AVAILABLE'
  references: {
    result_id: number
    before_image_name: string | null
    after_image_name: string | null
  }[]
}

export interface HistoryDeletionPreview<Id> {
  deletable_ids: Id[]
  excluded: HistoryDeletionExclusion<Id>[]
  confirmation_token: string | null
  impacts: HistoryDeletionImpact<Id>[]
}

export interface HistoryDeletionResult<Id> {
  deleted_ids: Id[]
  skipped: HistoryDeletionExclusion<Id>[]
}

export type HistoryDeletionConfirmation<Id> =
  HistoryDeletionResult<Id> | { previewChanged: true; preview?: HistoryDeletionPreview<Id> }
