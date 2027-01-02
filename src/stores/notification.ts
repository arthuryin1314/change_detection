import { defineStore } from 'pinia'
import { shallowRef, watch } from 'vue'
import {
  claimNotificationReminders, clearReadNotifications, getNotifications, getUnreadNotifications,
  markAllNotificationsRead, markNotificationRead, openNotification,
} from '@/api/notification/messages'
import { useUsersStore } from '@/stores/users'
import type { NotificationItem, OfflineSummary, OpenedNotification } from '@/types/notification/messages'

interface NotificationAccess {
  allowed: ReadonlySet<string> | null
  denied: ReadonlySet<string>
}

export const useNotificationStore = defineStore('notification', () => {
  const users = useUsersStore()
  const unreadCount = shallowRef(0)
  const reminders = shallowRef<NotificationItem[]>([])
  const offlineSummaries = shallowRef<OfflineSummary[]>([])
  const items = shallowRef<NotificationItem[]>([])
  const nextPage = shallowRef<number | null>(null)
  const loading = shallowRef(false)
  const opened = shallowRef<OpenedNotification | null>(null)
  const access = shallowRef<NotificationAccess>({ allowed: null, denied: new Set() })
  let scope = 0
  let cursor: number | null = null
  let reconnectRequested = false
  let refreshTask: Promise<void> | null = null
  let unreadRequest = 0
  let accessRequest = 0
  let latestId = 0
  let bulkRead: { through: number; at: string } | null = null
  let listRevision = 0
  let listRequest = 0
  let listLoaded = false
  let inboxSummary: string | null = null
  let loadedInboxSummary: string | null = null
  let checkedReminderSummary: string | null = null
  let incomingDuringLoad: NotificationItem[] = []

  watch([() => users.sessionVersion, () => users.userInfo?.is_admin], () => {
    scope++
    cursor = null
    reconnectRequested = false
    refreshTask = null
    latestId = 0
    bulkRead = null
    unreadCount.value = 0
    reminders.value = []
    offlineSummaries.value = []
    items.value = []
    nextPage.value = null
    loading.value = false
    opened.value = null
    access.value = { allowed: null, denied: new Set() }
    listLoaded = false
    inboxSummary = null
    loadedInboxSummary = null
    checkedReminderSummary = null
    incomingDuringLoad = []
  }, { flush: 'sync' })

  function canViewType(type: string): boolean {
    const { allowed, denied } = access.value
    return allowed === null ? !denied.has(type) : allowed.has(type)
  }

  function redact(item: NotificationItem): NotificationItem {
    return canViewType(item.operation_type)
      ? item
      : { ...item, outcome: null, title: '消息内容无权查看', reason: null }
  }

  function redactCaches(lostAccess: boolean): void {
    reminders.value = reminders.value.filter(item => canViewType(item.operation_type))
    items.value = items.value.map(redact)
    incomingDuringLoad = incomingDuringLoad.map(redact)
    if (lostAccess) offlineSummaries.value = []
    if (opened.value !== null && opened.value.target.status !== 'forbidden' && !canViewType(opened.value.item.operation_type)) opened.value = null
  }

  function setAllowedTypes(types: string[]): void {
    const previous = access.value.allowed
    const allowed = new Set(types)
    if (previous !== null && previous.size === allowed.size && types.every(type => previous.has(type))) return
    access.value = { allowed, denied: new Set() }
    const lostAccess = previous === null ? allowed.size === 0 : [...previous].some(type => !allowed.has(type))
    redactCaches(lostAccess)
  }

  function denyType(type: string): void {
    accessRequest++
    if (!canViewType(type)) return
    const { allowed, denied } = access.value
    access.value = allowed === null
      ? { allowed, denied: new Set([...denied, type]) }
      : { allowed: new Set([...allowed].filter(value => value !== type)), denied }
    redactCaches(true)
  }

  async function updateUnread(activeScope: number, includeActiveCount = false) {
    const request = ++unreadRequest
    const permissionCheck = ++accessRequest
    const unread = await getUnreadNotifications(includeActiveCount)
    if (scope === activeScope && permissionCheck === accessRequest) setAllowedTypes(unread.allowed_types)
    if (scope === activeScope && request === unreadRequest) {
      unreadCount.value = unread.unread_count
      latestId = unread.latest_id
      if (unread.active_count !== undefined) {
        inboxSummary = `${unread.active_count}:${unread.unread_count}:${unread.latest_id}`
      }
    }
    return unread
  }

  async function pullReminders(activeScope: number, includeActiveCount: boolean): Promise<void> {
    if (reconnectRequested || cursor === null) {
      reconnectRequested = false
      const currentAccess = access.value
      const summary = await claimNotificationReminders('offline')
      if (scope !== activeScope) return
      cursor = summary.cursor
      if (access.value === currentAccess && Object.values(summary.counts).some(count => count > 0)) {
        offlineSummaries.value = [...offlineSummaries.value, { id: summary.cursor, counts: summary.counts }]
      }
    }
    const unread = await updateUnread(activeScope, includeActiveCount)
    if (scope !== activeScope) return
    if (reconnectRequested) return pullReminders(activeScope, includeActiveCount)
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
        const withRead = item.read_at === null && readAt ? { ...item, read_at: readAt } : applyBulkRead(item)
        return redact(withRead)
      })
      // Upload already acknowledged the saved image. Keep map success in the message list without a second pop-up.
      const visible = arrivals.filter(item => item.outcome !== null && item.read_at === null
        && !(item.operation_type === 'image_map_publication' && item.outcome === 'success'))
      reminders.value = [...reminders.value, ...visible]
      const newest = arrivals.reverse()
      if (loading.value) incomingDuringLoad = joinPages(newest, incomingDuringLoad)
      if (listLoaded) items.value = joinPages(newest, items.value)
    }
    if (reconnectRequested) await pullReminders(activeScope, includeActiveCount)
  }

  function refresh(offline = false, includeActiveCount = false): Promise<void> {
    reconnectRequested ||= offline
    if (refreshTask !== null) return refreshTask
    const task = pullReminders(scope, includeActiveCount).finally(() => {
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

  async function loadList(mode: 'first' | 'older' | 'head' | 'sync' = 'first'): Promise<void> {
    if (loading.value || (mode === 'older' && nextPage.value === null)) return
    const activeScope = scope
    const revision = listRevision
    const request = ++listRequest
    const previousHead = items.value[0]?.id ?? 0
    const previousSize = items.value.length
    const summaryAtStart = inboxSummary
    const lastReminderId = reminders.value.at(-1)?.id ?? 0
    incomingDuringLoad = []
    loading.value = true
    try {
      let before = mode === 'older' ? nextPage.value : null
      const received: NotificationItem[] = []
      do {
        const response = await getNotifications(before)
        if (scope !== activeScope || revision !== listRevision) return
        received.push(...response.items)
        before = response.next_before_id
      } while (mode === 'sync' && before !== null && received.length < previousSize)
      const current = received.map(item => redact(applyBulkRead(item)))
      if (mode === 'head') {
        items.value = joinPages(joinPages(incomingDuringLoad, current), items.value)
        if (before === null || before > previousHead) {
          nextPage.value = before
        }
      } else {
        items.value = mode === 'sync' ? joinPages(current, incomingDuringLoad)
          : joinPages(mode === 'older' ? items.value : incomingDuringLoad, current)
        nextPage.value = before
        if (mode === 'sync' || mode === 'first') loadedInboxSummary = summaryAtStart
        if (mode === 'sync' && lastReminderId > 0) {
          const unreadIds = new Set(current.filter(item => item.read_at === null).map(item => item.id))
          // Keep arrivals during this request and reminders older than the refreshed range.
          reminders.value = reminders.value.filter(item => item.id > lastReminderId
            || (before !== null && item.id < before) || unreadIds.has(item.id))
        }
      }
      listLoaded = true
    } finally {
      if (scope === activeScope && request === listRequest) loading.value = false
    }
  }

  async function syncReminderCards(): Promise<void> {
    const summary = inboxSummary
    const [oldest] = reminders.value
    if (oldest === undefined || summary === checkedReminderSummary) return
    const activeScope = scope
    const checked = new Set(reminders.value.map(item => item.id))
    const unreadIds = new Set<number>()
    let before: number | null = null
    do {
      const page = await getNotifications(before)
      if (scope !== activeScope) return
      for (const item of page.items) {
        if (item.read_at === null && checked.has(item.id)) unreadIds.add(item.id)
      }
      before = page.next_before_id
    } while (before !== null && before > oldest.id)
    reminders.value = reminders.value.filter(item => !checked.has(item.id) || unreadIds.has(item.id))
    checkedReminderSummary = summary
  }

  async function syncVisibleMessages(listVisible = true): Promise<void> {
    if (!listVisible || !listLoaded) return syncReminderCards()
    if (loadedInboxSummary !== inboxSummary) await loadList('sync')
    else if (latestId > (items.value[0]?.id ?? 0)) await loadList('head')
  }

  function updateItems(update: (item: NotificationItem) => NotificationItem) {
    listRevision++
    items.value = items.value.map(update)
  }

  function applyBulkRead(item: NotificationItem): NotificationItem {
    return bulkRead !== null && item.id <= bulkRead.through && item.read_at === null
      ? { ...item, read_at: bulkRead.at }
      : item
  }

  async function open(id: number, { showDetails = true } = {}) {
    const activeScope = scope
    const result = await openNotification(id)
    if (scope !== activeScope) return null
    if (result.target.status === 'forbidden' && result.item.outcome === null) denyType(result.item.operation_type)
    const message = redact(result.item)
    updateItems(item => item.id === id ? message : item)
    dismiss(id)
    unreadRequest++
    unreadCount.value = result.unread_count
    const detail = canViewType(message.operation_type) ? result : {
      ...result, item: message, target: { status: 'forbidden' as const, model_id: null, version_id: null },
    }
    if (showDetails) opened.value = detail
    return detail
  }

  async function markRead(id: number | null) {
    if (id === null) {
      await markAllRead()
      return
    }
    const activeScope = scope
    const response = await markNotificationRead(id)
    if (scope !== activeScope) return
    unreadRequest++
    unreadCount.value = response.unread_count
    const now = new Date().toISOString()
    updateItems(item => item.id === id && item.read_at === null ? { ...item, read_at: now } : item)
    dismiss(id)
  }

  async function markAllRead(): Promise<void> {
    const activeScope = scope
    const previousUnreadRequest = unreadRequest
    const response = await markAllNotificationsRead()
    if (scope !== activeScope) return
    const through = response.read_through_id
    const shouldRecheck = latestId > through || unreadRequest !== previousUnreadRequest
    unreadRequest++

    if (bulkRead === null || bulkRead.through < through) bulkRead = { through, at: new Date().toISOString() }
    updateItems(applyBulkRead)
    reminders.value = reminders.value.filter(item => item.id > through)
    const stillUnread = new Set([...items.value, ...reminders.value]
      .filter(item => item.id > through && item.read_at === null).map(item => item.id))
    unreadCount.value = Math.max(response.unread_count, stillUnread.size)
    if (shouldRecheck) {
      // Keep the confirmed write and let the next poll retry a failed count lookup.
      await updateUnread(activeScope).catch(() => null)
    }
  }

  async function clearRead(before: string) {
    const activeScope = scope
    const result = await clearReadNotifications(before)
    if (scope !== activeScope) return null
    listRevision++
    listRequest++
    loading.value = false
    items.value = []
    nextPage.value = null
    listLoaded = false
    return result.deleted_count
  }

  return {
    unreadCount, reminders, offlineSummaries, items, nextPage, loading, opened,
    refresh, dismiss, dismissSummary, loadList, syncVisibleMessages, open, markRead, clearRead, canViewType,
  }
})
