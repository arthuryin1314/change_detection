import { AxiosError } from 'axios'
import request from '@/utils/http/request'
import { isRecord } from '@/utils/http/apiError'
import type { NotificationCounts, NotificationItem, OpenedNotification, ReadNotificationsPreview } from '@/types/notification/messages'

const path = '/notifications'
const options = { silentError: true, timeout: 10000 }
const outcomes = ['success', 'failed', 'partial', 'cancelled', 'stopped'] as const
const targetStatuses = ['available', 'deleted', 'forbidden', 'expired'] as const

interface UnreadCount {
  unread_count: number
}

interface UnreadStatus extends UnreadCount {
  latest_id: number
  allowed_types: string[]
  active_count?: number
}

interface BulkReadResult extends UnreadCount {
  read_through_id: number
}

interface ReminderBatch {
  cursor: number
  items: NotificationItem[]
  counts: NotificationCounts
  has_more: boolean
}

interface MessagePage {
  items: NotificationItem[]
  next_before_id: number | null
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

function isId(value: unknown): value is number {
  return isCount(value) && value > 0
}

function isDate(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value))
}

function isItem(data: unknown): data is NotificationItem {
  return isRecord(data) && isId(data.id) && typeof data.operation_type === 'string' && typeof data.title === 'string'
    && (data.outcome === null || outcomes.some(outcome => outcome === data.outcome))
    && (data.reason === null || typeof data.reason === 'string')
    && isDate(data.created_at) && (data.read_at === null || isDate(data.read_at))
}

function isItemList(value: unknown): value is NotificationItem[] {
  return Array.isArray(value) && value.every(isItem)
}

function hasUnreadCount(value: unknown): value is UnreadCount {
  return isRecord(value) && isCount(value.unread_count)
}

async function checked<T>(response: Promise<unknown>, valid: (data: unknown) => data is T): Promise<T> {
  const data = await response
  if (!valid(data)) throw new AxiosError('暂时无法读取消息，请稍后再试。', AxiosError.ERR_BAD_RESPONSE)
  return data
}

export function getUnreadNotifications(includeActiveCount = false) {
  const params = includeActiveCount ? { include_active_count: true } : undefined
  return checked(request.get(`${path}/unread`, { ...options, params }), (data): data is UnreadStatus =>
    isRecord(data) && isCount(data.unread_count) && isCount(data.latest_id)
    && Array.isArray(data.allowed_types) && data.allowed_types.every(type => typeof type === 'string')
    && (data.active_count === undefined || isCount(data.active_count)))
}

export function claimNotificationReminders(mode: 'offline' | 'online') {
  return checked(request.post(`${path}/reminders`, { mode }, options), (data): data is ReminderBatch => {
    if (!isRecord(data)) return false
    const counts = data.counts
    return isCount(data.cursor) && typeof data.has_more === 'boolean' && isItemList(data.items)
      && isRecord(counts) && outcomes.every(outcome => isCount(counts[outcome]))
  })
}

export function getNotifications(beforeId: number | null) {
  const params = beforeId === null ? { limit: 20 } : { limit: 20, before_id: beforeId }
  return checked(request.get(path, { ...options, params }), (data): data is MessagePage =>
    isRecord(data) && isItemList(data.items) && (data.next_before_id === null || isId(data.next_before_id)
      && (beforeId === null || data.next_before_id < beforeId)))
}

export function openNotification(id: number) {
  return checked(request.post(`${path}/${id}/open`, undefined, options), (data): data is OpenedNotification => {
    if (!isRecord(data) || !isItem(data.item) || data.item.id !== id || !isCount(data.unread_count)) return false
    const target = data.target
    if (!isRecord(target) || !targetStatuses.some(status => status === target.status)) return false
    if (data.item.operation_type === 'image_map_publication') {
      return target.status !== 'available' || isId(target.image_id)
        && (target.content_version === null || typeof target.content_version === 'string' && target.content_version.length > 0)
    }
    if (data.item.operation_type === 'change_mapping') {
      return target.status !== 'available' || isId(target.change_result_id)
    }
    if (data.item.operation_type === 'pdf_report' || data.item.operation_type === 'change_zip') {
      return target.status !== 'available' || isId(target.task_id)
    }
    if ('task_id' in target) return target.status === 'available' && isId(target.task_id)
    return (target.model_id === null || isId(target.model_id))
      && (target.version_id === null || isId(target.version_id))
  })
}

export function markNotificationRead(id: number) {
  return checked(request.post(`${path}/${id}/read`, undefined, options), hasUnreadCount)
}

export function markAllNotificationsRead() {
  return checked(request.post(`${path}/read-all`, undefined, options), (data): data is BulkReadResult =>
    isRecord(data) && isCount(data.unread_count) && isCount(data.read_through_id))
}

export function previewClearReadNotifications() {
  return checked(request.get(`${path}/read`, options), (data): data is ReadNotificationsPreview =>
    isRecord(data) && isCount(data.count) && isDate(data.before))
}

export function clearReadNotifications(before: string) {
  return checked(request.delete(`${path}/read`, { ...options, params: { before } }), (data): data is { deleted_count: number } =>
    isRecord(data) && isCount(data.deleted_count))
}
