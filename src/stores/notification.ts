import { defineStore } from 'pinia'
import { shallowRef, watch } from 'vue'
import {
  claimNotificationReminders, clearReadNotifications, getNotifications, getUnreadNotifications,
  markAllNotificationsRead, markNotificationRead, openNotification,
} from '@/api/notification/messages'
import { useUsersStore } from '@/stores/users'
import type { NotificationItem, OfflineSummary } from '@/types/notification/messages'

export const useNotificationStore = defineStore('notification', () => {
  const users = useUsersStore()
  const unreadCount = shallowRef(0)
  const reminders = shallowRef<NotificationItem[]>([])
  const offlineSummaries = shallowRef<OfflineSummary[]>([])
  const items = shallowRef<NotificationItem[]>([])
  const nextPage = shallowRef<number | null>(null)
  const loading = shallowRef(false)
  let scope = 0
  let cursor: number | null = null
  let reconnectRequested = false
  let refreshTask: Promise<void> | null = null
  let unreadRequest = 0
  let listRevision = 0
  let listLoaded = false
  let incomingDuringLoad: NotificationItem[] = []

  watch([() => users.sessionVersion, () => users.userInfo?.is_admin], () => {
    scope++
    cursor = null
    reconnectRequested = false
    refreshTask = null
    unreadCount.value = 0
    reminders.value = []
    offlineSummaries.value = []
    items.value = []
    nextPage.value = null
    loading.value = false
    listLoaded = false
    incomingDuringLoad = []
  }, { flush: 'sync' })

  async function updateUnread(activeScope: number) {
    const request = ++unreadRequest
    const unread = await getUnreadNotifications()
    if (scope === activeScope && request === unreadRequest) unreadCount.value = unread.unread_count
    return unread
  }

  async function pullReminders(activeScope: number): Promise<void> {
    if (reconnectRequested || cursor === null) {
      reconnectRequested = false
      const summary = await claimNotificationReminders('offline')
      if (scope !== activeScope) return
      cursor = summary.cursor
      if (Object.values(summary.counts).some(count => count > 0)) {
        offlineSummaries.value = [...offlineSummaries.value, { id: summary.cursor, counts: summary.counts }]
      }
    }
    const unread = await updateUnread(activeScope)
    if (scope !== activeScope) return
    if (reconnectRequested) return pullReminders(activeScope)
    if (cursor === null || unread.latest_id <= cursor) return
    let hasMore = true
    while (hasMore && !reconnectRequested) {
      const result = await claimNotificationReminders('online')
      if (scope !== activeScope) return
      cursor = result.cursor
      hasMore = result.has_more
      if (result.items.length === 0) continue
      const readTimes = new Map(items.value.map(item => [item.id, item.read_at]))
      const arrivals = result.items.map(item => {
        const readAt = readTimes.get(item.id)
        return item.read_at === null && readAt ? { ...item, read_at: readAt } : item
      })
      const visible = arrivals.filter(item => item.outcome !== null && item.read_at === null)
      reminders.value = [...reminders.value, ...visible]
      const newest = arrivals.reverse()
      if (loading.value) incomingDuringLoad = joinPages(newest, incomingDuringLoad)
      if (listLoaded) items.value = joinPages(newest, items.value)
    }
    if (reconnectRequested) await pullReminders(activeScope)
  }

  function refresh(offline = false): Promise<void> {
    reconnectRequested ||= offline
    if (refreshTask !== null) return refreshTask
    const task = pullReminders(scope).finally(() => {
      if (refreshTask === task) refreshTask = null
    })
    refreshTask = task
    return task
  }

  function dismiss(id: number): void {
    reminders.value = reminders.value.filter(item => item.id !== id)
  }

  function dismissSummary(id: number): void {
    offlineSummaries.value = offlineSummaries.value.filter(summary => summary.id !== id)
  }

  function joinPages(newer: NotificationItem[], older: NotificationItem[]) {
    const knownIds = new Set(newer.map(item => item.id))
    return newer.concat(older.filter(item => !knownIds.has(item.id))).sort((left, right) => right.id - left.id)
  }

  async function loadList(append = false): Promise<void> {
    if (loading.value || (append && nextPage.value === null)) return
    const activeScope = scope
    const revision = listRevision
    incomingDuringLoad = []
    loading.value = true
    try {
      const response = await getNotifications(append ? nextPage.value : null)
      if (scope !== activeScope || revision !== listRevision) return
      items.value = append
        ? joinPages(items.value, response.items)
        : joinPages(incomingDuringLoad, response.items)
      nextPage.value = response.next_before_id
      listLoaded = true
    } finally {
      if (scope === activeScope) loading.value = false
    }
  }

  function updateItems(update: (item: NotificationItem) => NotificationItem) {
    listRevision++
    items.value = items.value.map(update)
  }

  async function open(id: number) {
    const activeScope = scope
    const result = await openNotification(id)
    if (scope !== activeScope) return null
    updateItems(item => item.id === id ? result.item : item)
    dismiss(id)
    unreadRequest++
    unreadCount.value = result.unread_count
    return result
  }

  async function markRead(id: number | null) {
    const activeScope = scope
    const lastReminder = reminders.value.at(-1)?.id
    const response = await (id === null ? markAllNotificationsRead() : markNotificationRead(id))
    if (scope !== activeScope) return
    unreadRequest++
    unreadCount.value = response.unread_count
    const now = new Date().toISOString()
    updateItems(item => (id === null || item.id === id) && item.read_at === null ? { ...item, read_at: now } : item)
    if (id === null && lastReminder !== undefined) {
      reminders.value = reminders.value.filter(item => item.id > lastReminder)
    } else if (id !== null) {
      dismiss(id)
    }
  }

  async function clearRead(before: string) {
    const activeScope = scope
    const result = await clearReadNotifications(before)
    if (scope !== activeScope) return null
    listRevision++
    items.value = []
    nextPage.value = null
    listLoaded = false
    return result.deleted_count
  }

  return {
    unreadCount, reminders, offlineSummaries, items, nextPage, loading,
    refresh, dismiss, dismissSummary, loadList, open, markRead, clearRead,
  }
})
