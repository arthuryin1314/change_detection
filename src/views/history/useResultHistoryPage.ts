import { computed, onBeforeUnmount, onMounted, watch, type ComputedRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { AreaUnit } from '@/utils/areaUnits'
import {
  createResultHistorySession,
  type ResultHistoryApi,
  type ResultHistorySession,
  type ResultHistoryView,
} from './resultHistorySession'

export interface ResultHistoryPageOptions<Id extends string | number, Item, Detail> {
  routeName: string
  filterQueryKey?: string
  api: ResultHistoryApi<Id, Item, Detail>
  parseResultId(value: string | null): Id | null
  formatError(error: unknown): string
}

export interface ResultHistoryPage<Id extends string | number, Item, Detail> {
  session: ResultHistorySession<Id, Item, Detail>
  view: ComputedRef<ResultHistoryView<Id, Item, Detail>>
  selectedUnit: ComputedRef<AreaUnit>
  openResult(id: string | number): void
  changePage(page: number): void
  backToList(): void
  refreshAfterDeletion(deletedIds: (string | number)[]): Promise<void>
}

function queryValue(value: unknown): string | null {
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : null
  return typeof value === 'string' ? value : null
}

function positivePage(value: unknown): number {
  const parsed = Number(queryValue(value))
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 1
}

export function useResultHistoryPage<Id extends string | number, Item, Detail>(
  options: ResultHistoryPageOptions<Id, Item, Detail>,
): ResultHistoryPage<Id, Item, Detail> {
  const route = useRoute()
  const router = useRouter()
  const readResultId = () => options.parseResultId(queryValue(route.query.resultId))
  const readFilter = () => options.filterQueryKey === undefined
    ? null
    : queryValue(route.query[options.filterQueryKey])
  const session = createResultHistorySession(options.api, {
    initialPage: positivePage(route.query.page),
    initialResultId: readResultId(),
    formatError: options.formatError,
  })
  const view = session.view
  const selectedUnit = computed<AreaUnit>({
    get: () => view.value.unit,
    set: session.setUnit,
  })

  function navigate(page: number, resultId: Id | null, replace = false): void {
    const query: Record<string, string> = { page: String(page) }
    const filter = readFilter()
    if (options.filterQueryKey !== undefined && filter !== null) query[options.filterQueryKey] = filter
    if (resultId !== null) query.resultId = String(resultId)
    const location = { name: options.routeName, query }
    if (replace) void router.replace(location)
    else void router.push(location)
  }

  function openResult(id: string | number): void {
    const resultId = options.parseResultId(String(id))
    if (resultId !== null) navigate(view.value.page, resultId)
  }

  function changePage(page: number): void {
    navigate(page, null)
  }

  function backToList(): void {
    navigate(view.value.page, null)
  }

  async function refreshAfterDeletion(deletedIds: (string | number)[]): Promise<void> {
    const { page, selectedId } = view.value
    const filter = readFilter()
    const list = session.loadList(page)
    if (selectedId !== null && deletedIds.some(id => String(id) === String(selectedId))) {
      session.closeDetail()
      navigate(page, null, true)
    } else {
      void session.refreshDetail()
    }
    await list
    const refreshed = view.value
    const lastPage = Math.max(1, Math.ceil(refreshed.total / refreshed.pageSize))
    if (refreshed.listStatus === 'empty' && refreshed.page === page && page > lastPage && readFilter() === filter) {
      navigate(lastPage, refreshed.selectedId, true)
    }
  }

  watch(
    [() => route.query.page, () => route.query.resultId, readFilter],
    ([, , filter], [, , previousFilter]) => {
      const page = positivePage(route.query.page)
      const resultId = readResultId()
      if (page !== view.value.page || filter !== previousFilter) void session.loadList(page)
      if (resultId === null) {
        if (view.value.selectedId !== null) session.closeDetail()
      } else if (resultId !== view.value.selectedId) {
        void session.openDetail(resultId)
      }
    },
  )

  onMounted(() => {
    void session.load()
  })
  onBeforeUnmount(session.destroy)

  return { session, view, selectedUnit, openResult, changePage, backToList, refreshAfterDeletion }
}
