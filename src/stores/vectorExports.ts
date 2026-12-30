import { defineStore } from 'pinia'
import { onScopeDispose, shallowReactive, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { authorizeVectorDownload, findVectorExport, getVectorExport, submitVectorExport } from '@/api/result/vectorExport'
import { useUsersStore } from '@/stores/users'
import type { VectorExportItem, VectorExportRequest } from '@/types/result/vectorExport'
import { getRequestError } from '@/utils/http/apiError'
import { vectorExportPending } from '@/utils/result/vectorExport'

const pollDelay = 1500
const changedSessionMessage = '登录状态已变更，请重新打开页面后再下载。'

function keyOf(query: VectorExportRequest): string {
  return `${query.source}/${query.result_id}/${query.format}`
}

export const useVectorExportsStore = defineStore('vector-exports', () => {
  const users = useUsersStore()
  const items = shallowReactive(new Map<string, VectorExportItem>())
  const pending = new Set<string>()
  // Only the tab that created the operation gets automatic download intent.
  const automatic = new Set<number>()
  const downloading = new Map<number, Promise<void>>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let polling = false

  function clear(): void {
    items.clear()
    pending.clear()
    automatic.clear()
    downloading.clear()
    clearTimeout(timer)
    timer = undefined
  }

  watch(() => users.sessionVersion, clear, { flush: 'sync' })
  onScopeDispose(clear)

  function clickDownload(url: string): void {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = ''
    anchor.click()
  }

  function startDownload(id: number, automatically: boolean): Promise<void> {
    if (!automatically && !users.isBrowserSessionCurrent()) return Promise.reject(new Error(changedSessionMessage))
    const current = downloading.get(id)
    if (current !== undefined) return current
    const version = users.sessionVersion
    automatic.delete(id)
    const operation = authorizeVectorDownload(id).then(url => {
      if (version !== users.sessionVersion) return
      if (automatically ? users.isPersistedSessionCurrent() : users.isBrowserSessionCurrent()) clickDownload(url)
      else if (!automatically) throw new Error(changedSessionMessage)
    }).finally(() => {
      if (downloading.get(id) === operation) downloading.delete(id)
    })
    downloading.set(id, operation)
    return operation
  }

  function download(id: number): Promise<void> {
    return startDownload(id, false)
  }

  function schedule(): void {
    if (timer !== undefined || polling || pending.size === 0) return
    timer = setTimeout(() => { timer = undefined; void poll() }, pollDelay)
  }

  async function poll(): Promise<void> {
    const version = users.sessionVersion
    const sameSession = () => version === users.sessionVersion
    const canDownload = () => sameSession() && users.isPersistedSessionCurrent()
    polling = true
    try {
      await Promise.all([...pending].map(async key => {
        const current = items.get(key)
        if (current === undefined) { pending.delete(key); return }
        let item: VectorExportItem
        try {
          item = await getVectorExport(current.id)
        } catch (cause) {
          const failure = getRequestError(cause)
          if (sameSession() && items.get(key) === current && (failure.status === 403 || failure.status === 404)) {
            items.set(key, { ...current, status: 'unavailable', reason: failure.message })
            pending.delete(key)
            automatic.delete(current.id)
          }
          return
        }
        if (!sameSession() || items.get(key) !== current) return
        items.set(key, item)
        if (vectorExportPending(item.status)) return
        pending.delete(key)
        if (!automatic.delete(item.id) || item.status !== 'ready' || !canDownload()) return
        void startDownload(item.id, true).catch(() => {
          if (canDownload()) ElMessage.warning('浏览器暂未发起下载，请到消息与任务中心手动下载。')
        })
      }))
    } finally {
      polling = false
      schedule()
    }
  }

  function remember(key: string, item: VectorExportItem | null): void {
    const previousId = items.get(key)?.id
    if (previousId !== undefined && previousId !== item?.id) automatic.delete(previousId)
    if (item === null) items.delete(key)
    else items.set(key, item)
    if (item !== null && (vectorExportPending(item.status) || automatic.has(item.id))) {
      pending.add(key)
      schedule()
    } else {
      pending.delete(key)
    }
  }

  function item(query: VectorExportRequest): VectorExportItem | undefined {
    return items.get(keyOf(query))
  }

  async function lookup(query: VectorExportRequest, signal: AbortSignal): Promise<void> {
    const version = users.sessionVersion
    const key = keyOf(query)
    const current = items.get(key)
    const found = await findVectorExport(query, signal)
    if (version === users.sessionVersion && !signal.aborted && items.get(key) === current) remember(key, found)
  }

  async function submit(query: VectorExportRequest): Promise<VectorExportItem> {
    const version = users.sessionVersion
    const { item, created } = await submitVectorExport(query)
    if (version === users.sessionVersion) {
      const key = keyOf(query)
      const current = items.get(key)
      if (current !== undefined && current.id > item.id) return item
      if (created) automatic.add(item.id)
      if (current?.id === item.id && !vectorExportPending(current.status) && vectorExportPending(item.status)) {
        remember(key, current)
      } else {
        remember(key, item)
      }
    }
    return item
  }

  return { items, item, lookup, download, submit }
})
