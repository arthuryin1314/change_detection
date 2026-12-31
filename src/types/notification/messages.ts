export type NotificationOutcome = 'success' | 'failed' | 'partial' | 'cancelled' | 'stopped'
export type NotificationCounts = Record<NotificationOutcome, number>

export interface OfflineSummary {
  id: number
  counts: NotificationCounts
}

export interface NotificationItem {
  id: number
  operation_type: string
  outcome: NotificationOutcome | null
  title: string
  reason: string | null
  created_at: string
  read_at: string | null
}

type UnavailableTarget = { status: 'deleted' | 'forbidden' | 'expired' }

export interface NotificationModelTarget {
  status: 'available'
  model_id: number | null
  version_id: number | null
}

interface NotificationImageTarget {
  status: 'available'
  image_id: number
  content_version: string | null
}

export interface OpenedNotification {
  item: NotificationItem
  unread_count: number
  target: NotificationModelTarget | NotificationImageTarget | UnavailableTarget
    | { status: 'available'; task_id: number }
    | { status: 'available'; change_result_id: number }
}

export interface ReadNotificationsPreview {
  count: number
  before: string
}
