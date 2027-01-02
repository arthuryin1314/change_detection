import { onBeforeUnmount, onMounted, watch } from 'vue'
import { useNotificationStore } from '@/stores/notification'
import { useUsersStore } from '@/stores/users'
import { getRequestError } from '@/utils/http/apiError'

const refreshInterval = 5000

export function useNotificationPolling(listVisible: () => boolean) {
  const notifications = useNotificationStore()
  const users = useUsersStore()
  let timer: ReturnType<typeof setTimeout> | undefined
  let run = 0
  let summarizeOnReconnect = false

  function restart(): void {
    clearTimeout(timer)
    const current = ++run
    if (!users.token || users.userInfo === null || document.hidden || !navigator.onLine) return

    async function poll(): Promise<void> {
      try {
        await notifications.refresh(summarizeOnReconnect, listVisible() || notifications.reminders.length > 0)
        if (current === run) {
          summarizeOnReconnect = false
          await notifications.syncVisibleMessages(listVisible())
        }
      } catch (cause) {
        if (current === run && getRequestError(cause).kind === 'network') summarizeOnReconnect = true
      } finally {
        if (current === run) timer = setTimeout(() => { void poll() }, refreshInterval)
      }
    }

    void poll()
  }

  function disconnected(): void {
    summarizeOnReconnect = true
    restart()
  }

  watch([() => users.sessionVersion, () => users.userInfo?.is_admin], restart)
  onMounted(() => {
    document.addEventListener('visibilitychange', restart)
    window.addEventListener('online', restart)
    window.addEventListener('offline', disconnected)
    restart()
  })
  onBeforeUnmount(() => {
    run++
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', restart)
    window.removeEventListener('online', restart)
    window.removeEventListener('offline', disconnected)
  })
}
