import { defineStore } from 'pinia'
import { shallowReactive, watch } from 'vue'
import { authorizeChangeZipDownload, findChangeZip, submitChangeZip } from '@/api/change/changeZip'
import { useUsersStore } from '@/stores/users'
import type { ChangeZipItem } from '@/types/change/changeZip'
import { downloadFileUrl } from '@/utils/file/download'

export const useChangeZipsStore = defineStore('change-zips', () => {
  const users = useUsersStore()
  const items = shallowReactive(new Map<string, ChangeZipItem | null>())
  const submitting = shallowReactive(new Set<string>())
  const downloading = shallowReactive(new Set<number>())

  watch(() => users.sessionVersion, () => {
    items.clear()
    submitting.clear()
    downloading.clear()
  }, { flush: 'sync' })

  async function lookup(resultId: string, signal?: AbortSignal): Promise<ChangeZipItem | null> {
    const version = users.sessionVersion
    const before = items.get(resultId)
    const found = await findChangeZip(resultId, signal)
    if (version !== users.sessionVersion || signal?.aborted) return null
    if (items.get(resultId) === before) items.set(resultId, found)
    return items.get(resultId) ?? null
  }

  async function submit(resultId: string): Promise<void> {
    if (submitting.has(resultId)) return
    if (!users.isBrowserSessionCurrent()) throw new Error('登录状态已变更，请重新打开页面后再打包。')
    const version = users.sessionVersion
    submitting.add(resultId)
    try {
      const item = await submitChangeZip(resultId)
      if (version === users.sessionVersion) items.set(resultId, item)
    } finally {
      if (version === users.sessionVersion) submitting.delete(resultId)
    }
  }

  async function download(id: number): Promise<void> {
    if (downloading.has(id)) return
    const changedSessionMessage = '登录状态已变更，请重新打开页面后再下载。'
    if (!users.isBrowserSessionCurrent()) throw new Error(changedSessionMessage)
    const version = users.sessionVersion
    downloading.add(id)
    try {
      const url = await authorizeChangeZipDownload(id)
      if (version !== users.sessionVersion || !users.isBrowserSessionCurrent()) throw new Error(changedSessionMessage)
      downloadFileUrl(url)
    } finally {
      if (version === users.sessionVersion) downloading.delete(id)
    }
  }

  return { items, submitting, downloading, lookup, submit, download }
})
