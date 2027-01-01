import { onDeactivated, onScopeDispose, shallowRef } from 'vue'
import { getImageDetails } from '@/api/image/catalog'
import type { ImageRecord } from '@/types/image/catalog'
import { isImageContentVersion } from '@/utils/image/selection'

export async function loadVerifiedImage(image: ImageRecord, signal: AbortSignal): Promise<ImageRecord> {
  const details = await getImageDetails(image.id, undefined, { signal, silentError: true })
  if (details.id !== image.id || !isImageContentVersion(details.content_version)) {
    throw new Error('暂时无法核对所选影像的内容版本，请重新选择。')
  }
  // The first verification can fill a missing version. A replacement writes a different original file.
  if (image.img_path !== details.img_path) throw new Error(`“${image.image_name}”的原图已替换，请刷新页面后重新选择。`)
  return details
}

export function useInferenceImageSelection<Slot extends string>() {
  const checks = new Map<Slot, AbortController>()
  const pending = shallowRef(false)

  function cancel(slot: Slot): void {
    checks.get(slot)?.abort()
    checks.delete(slot)
    pending.value = checks.size > 0
  }

  function clear(): void {
    for (const controller of checks.values()) controller.abort()
    checks.clear()
    pending.value = false
  }

  async function verify(slot: Slot, image: ImageRecord, accept: (image: ImageRecord) => void, reject: (error: unknown) => void): Promise<void> {
    cancel(slot)
    const controller = new AbortController()
    checks.set(slot, controller)
    pending.value = true
    try {
      const details = await loadVerifiedImage(image, controller.signal)
      if (!controller.signal.aborted) accept(details)
    } catch (cause) {
      if (!controller.signal.aborted) reject(cause)
    } finally {
      if (checks.get(slot) === controller) cancel(slot)
    }
  }

  onDeactivated(clear)
  onScopeDispose(clear)
  return { pending, verify, cancel, clear }
}
