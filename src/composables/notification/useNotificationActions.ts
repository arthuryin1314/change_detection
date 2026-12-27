import { shallowRef } from 'vue'
import { ElMessage } from 'element-plus'
import { useNotificationStore } from '@/stores/notification'
import { getRequestError } from '@/utils/http/apiError'

export function useNotificationActions() {
  const notifications = useNotificationStore()
  const pending = shallowRef(false)

  async function run(action: () => Promise<void>, fallback: string): Promise<void> {
    if (pending.value) return
    pending.value = true
    try {
      await action()
    } catch (cause) {
      const failure = getRequestError(cause, fallback)
      if (failure.kind !== 'cancelled' && !failure.notified) ElMessage.error(failure.message)
    } finally {
      pending.value = false
    }
  }

  function open(id: number, onOpen: () => void): void {
    void run(async () => {
      try {
        if (await notifications.open(id) !== null) onOpen()
      } catch (cause) {
        if (getRequestError(cause).status !== 404) throw cause
        notifications.dismiss(id)
        ElMessage.warning('这条消息已过期或已清除。')
        await notifications.loadList()
      }
    }, '暂时无法打开这条消息，请稍后再试。')
  }

  return { pending, run, open }
}
