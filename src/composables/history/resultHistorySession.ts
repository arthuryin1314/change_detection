import { computed, shallowRef, type ComputedRef } from 'vue'

export interface HistoryPage<Item> {
  items: Item[]
  total: number
  page: number
  page_size: number
}

export interface ResultHistoryApi<Id, Item, Detail> {
  list(page: number, pageSize: number): Promise<HistoryPage<Item>>
  get(resultId: Id): Promise<Detail>
}

export type HistoryListStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error'
export type HistoryDetailStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface ResultHistoryView<Id, Item, Detail> {
  items: Item[]
  total: number
  page: number
  pageSize: number
  selectedId: Id | null
  detail: Detail | null
  listStatus: HistoryListStatus
  detailStatus: HistoryDetailStatus
  listError: string | null
  detailError: string | null
  detailRefreshing: boolean
}

export interface ResultHistorySession<Id, Item, Detail> {
  readonly view: ComputedRef<ResultHistoryView<Id, Item, Detail>>
  load(): Promise<void>
  loadList(page?: number): Promise<void>
  openDetail(resultId: Id): Promise<void>
  refreshDetail(keepOnError?: (error: unknown) => boolean): Promise<void>
  closeDetail(): void
  destroy(): void
}

export interface ResultHistoryOptions<Id> {
  initialPage?: number
  initialResultId?: Id | null
  pageSize?: number
  formatError?: (error: unknown, reading: 'list' | 'detail') => string
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : '暂时无法读取历史记录，请稍后刷新页面。'
}

export function createResultHistorySession<Id, Item, Detail>(
  api: ResultHistoryApi<Id, Item, Detail>,
  options: ResultHistoryOptions<Id> = {},
): ResultHistorySession<Id, Item, Detail> {
  const pageSize = options.pageSize === undefined ? 20 : options.pageSize
  const initialPage = options.initialPage === undefined ? 1 : options.initialPage
  const initialResultId = options.initialResultId === undefined
    ? null
    : options.initialResultId
  const formatError = options.formatError === undefined ? errorMessage : options.formatError
  const items = shallowRef<Item[]>([])
  const total = shallowRef(0)
  const page = shallowRef(initialPage)
  const selectedId = shallowRef<Id | null>(initialResultId)
  const detail = shallowRef<Detail | null>(null)
  const listStatus = shallowRef<HistoryListStatus>('idle')
  const detailStatus = shallowRef<HistoryDetailStatus>('idle')
  const listError = shallowRef<string | null>(null)
  const detailError = shallowRef<string | null>(null)
  const detailRefreshing = shallowRef(false)
  let listRevision = 0
  let detailRevision = 0
  let destroyed = false

  const view = computed<ResultHistoryView<Id, Item, Detail>>(() => ({
    items: items.value,
    total: total.value,
    page: page.value,
    pageSize,
    selectedId: selectedId.value,
    detail: detail.value,
    listStatus: listStatus.value,
    detailStatus: detailStatus.value,
    listError: listError.value,
    detailError: detailError.value,
    detailRefreshing: detailRefreshing.value,
  }))

  async function loadList(targetPage?: number): Promise<void> {
    const nextPage = targetPage === undefined ? page.value : targetPage
    const requestRevision = ++listRevision
    page.value = nextPage
    listStatus.value = 'loading'
    listError.value = null
    try {
      const response = await api.list(nextPage, pageSize)
      if (destroyed || requestRevision !== listRevision) return
      items.value = response.items
      total.value = response.total
      page.value = response.page
      listStatus.value = response.items.length === 0 ? 'empty' : 'ready'
    } catch (error) {
      if (destroyed || requestRevision !== listRevision) return
      listStatus.value = 'error'
      listError.value = formatError(error, 'list')
    }
  }

  async function openDetail(resultId: Id, keepOnError?: (error: unknown) => boolean): Promise<void> {
    const requestRevision = ++detailRevision
    const previous = keepOnError === undefined ? null : detail.value
    selectedId.value = resultId
    detailError.value = null
    detailRefreshing.value = previous !== null
    if (previous === null) {
      detail.value = null
      detailStatus.value = 'loading'
    }
    try {
      const response = await api.get(resultId)
      if (destroyed || requestRevision !== detailRevision) return
      detail.value = response
      detailStatus.value = 'ready'
    } catch (error) {
      if (destroyed || requestRevision !== detailRevision) return
      detailError.value = formatError(error, 'detail')
      if (previous === null || keepOnError?.(error) !== true) {
        detail.value = null
        detailStatus.value = 'error'
      }
    } finally {
      if (requestRevision === detailRevision) detailRefreshing.value = false
    }
  }

  async function load(): Promise<void> {
    const requests: Promise<void>[] = [loadList()]
    if (selectedId.value !== null) requests.push(openDetail(selectedId.value))
    await Promise.all(requests)
  }

  async function refreshDetail(keepOnError?: (error: unknown) => boolean): Promise<void> {
    if (selectedId.value === null || detailRefreshing.value) return
    await openDetail(selectedId.value, keepOnError)
  }

  function closeDetail(): void {
    detailRevision += 1
    selectedId.value = null
    detail.value = null
    detailStatus.value = 'idle'
    detailError.value = null
    detailRefreshing.value = false
  }

  function destroy(): void {
    destroyed = true
    listRevision += 1
    detailRevision += 1
    detail.value = null
  }

  return {
    view,
    load,
    loadList,
    openDetail,
    refreshDetail,
    closeDetail,
    destroy,
  }
}
