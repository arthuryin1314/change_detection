import { onMounted, onScopeDispose, shallowRef, watch, type WatchSource } from 'vue'

const interval = 1500

export function useTaskPolling<T>(
  query: WatchSource<T>,
  load: (value: T, signal: AbortSignal) => Promise<boolean>,
  shouldPoll: () => boolean = () => true,
  pollEvery: () => number = () => interval,
) {
  const manualQuerying = shallowRef(false)
  let runQuery: (() => Promise<void>) | undefined
  let canPoll = true

  onMounted(() => {
    watch(query, (value, _, onCleanup) => {
      const controller = new AbortController()
      let current: Promise<void> | undefined
      let lastStart = 0
      let failures = 0
      const run = () => {
        if (current !== undefined) return current
        lastStart = Date.now()
        current = load(value, controller.signal).then(ok => {
          failures = ok ? 0 : Math.min(failures + 1, 5)
        }).finally(() => { current = undefined })
        return current
      }
      runQuery = run
      function poll() {
        const backoff = Math.min(30_000, interval * 2 ** failures)
        const delay = Math.max(pollEvery(), backoff)
        if (canPoll && shouldPoll() && (delay === interval || Date.now() - lastStart >= delay)) void run()
      }
      void run()
      const timer = setInterval(poll, interval)
      const document = globalThis.document
      const window = globalThis.window
      const navigator = globalThis.navigator
      function updateVisibility() {
        canPoll = !document.hidden && navigator.onLine
        if (canPoll && shouldPoll()) void run()
      }
      if (document !== undefined && window !== undefined) {
        canPoll = !document.hidden && navigator.onLine
        document.addEventListener('visibilitychange', updateVisibility)
        window.addEventListener('online', updateVisibility)
        window.addEventListener('offline', updateVisibility)
      }
      onCleanup(() => {
        clearInterval(timer)
        controller.abort()
        if (document === undefined || window === undefined) return
        document.removeEventListener('visibilitychange', updateVisibility)
        window.removeEventListener('online', updateVisibility)
        window.removeEventListener('offline', updateVisibility)
      })
    }, { immediate: true })
  })

  onScopeDispose(() => { runQuery = undefined })

  async function refresh(): Promise<void> {
    if (runQuery === undefined || manualQuerying.value) return
    manualQuerying.value = true
    try {
      await runQuery()
    } finally {
      manualQuerying.value = false
    }
  }

  return { refresh, manualQuerying }
}
