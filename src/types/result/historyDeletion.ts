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
}

export interface HistoryDeletionResult<Id> {
  deleted_ids: Id[]
  skipped: HistoryDeletionExclusion<Id>[]
}

export type HistoryDeletionConfirmation<Id> = HistoryDeletionResult<Id> | { previewChanged: true }
