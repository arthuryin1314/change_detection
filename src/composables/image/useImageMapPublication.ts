import { computed, onActivated, onDeactivated, onMounted, shallowRef, watch } from 'vue'
import { getImageDetails } from '@/api/image/catalog'
import { useUsersStore } from '@/stores/users'
import type { ImageRecord } from '@/types/image/catalog'
import { imageMapPublishing } from '@/utils/image/mapPublication'
import { sameImageContent } from '@/utils/image/selection'
import { getRequestError } from '@/utils/http/apiError'
import { imageMapUnavailable } from './imageMapLayer'

const pollDelay = 1000

export function useImageMapPublication(
  selected: () => ImageRecord | null,
  refreshed: (image: ImageRecord) => void,
  unavailable: (reason: string) => void,
): void {
  const users = useUsersStore()
  const active = shallowRef(false)
  const publishingKey = computed(() => {
    const image = selected()
    return imageMapPublishing(image) ? `${image.id}:${image.content_version ?? ''}` : null
  })

  onMounted(() => { active.value = true })
  onActivated(() => { active.value = true })
  onDeactivated(() => { active.value = false })

  watch([active, () => users.token, () => users.sessionVersion, publishingKey], ([watching, token, session, key], _, onCleanup) => {
    if (!watching || !token || key === null) return
    const image = selected()
    if (image === null) return
    const controller = new AbortController()
    const { signal } = controller
    const isCurrent = () => !signal.aborted && users.sessionVersion === session
    let delay = pollDelay
    let timer: ReturnType<typeof setTimeout> | undefined
    onCleanup(() => { clearTimeout(timer); controller.abort() })

    const poll = async (): Promise<void> => {
      let updated: ImageRecord
      try {
        updated = await getImageDetails(image.id, undefined, { signal, silentError: true })
      } catch (cause) {
        if (!isCurrent()) return
        const status = getRequestError(cause).status
        if (status === 403 || status === 404 || status === 409) {
          unavailable(imageMapUnavailable)
          return
        }
        delay = Math.min(delay * 2, 5000)
        timer = setTimeout(poll, delay)
        return
      }
      if (!isCurrent()) return
      if (!sameImageContent(image, updated)) {
        unavailable(`“${image.image_name}”的原图已变更，请重新选择。`)
        return
      }
      if (!imageMapPublishing(updated)) {
        refreshed(updated)
        return
      }
      delay = pollDelay
      timer = setTimeout(poll, delay)
    }
    queueMicrotask(() => { if (isCurrent()) void poll() })
  }, { flush: 'sync' })
}
