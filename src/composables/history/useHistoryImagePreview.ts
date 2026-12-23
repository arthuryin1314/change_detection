import { computed, shallowRef, type ComputedRef } from 'vue'
import type { ImageRecord } from '@/types/image/catalog'
import { getRequestError } from '@/utils/http/apiError'

export type ImagePreviewStatus = 'idle' | 'loading' | 'ready' | 'error'

export interface HistoryImagePreviewView {
  visible: boolean
  image: ImageRecord | null
  status: ImagePreviewStatus
  error: string | null
}

export interface HistoryImagePreview {
  readonly view: ComputedRef<HistoryImagePreviewView>
  open(imageId: number, expectedSha256: string): Promise<void>
  close(): void
}

export function useHistoryImagePreview(
  getImage: (imageId: number, expectedSha256: string) => Promise<ImageRecord>,
): HistoryImagePreview {
  const visible = shallowRef(false)
  const image = shallowRef<ImageRecord | null>(null)
  const status = shallowRef<ImagePreviewStatus>('idle')
  const error = shallowRef<string | null>(null)
  let revision = 0

  const view = computed<HistoryImagePreviewView>(() => ({
    visible: visible.value,
    image: image.value,
    status: status.value,
    error: error.value,
  }))

  async function open(imageId: number, expectedSha256: string): Promise<void> {
    const requestRevision = ++revision
    visible.value = true
    image.value = null
    status.value = 'loading'
    error.value = null
    try {
      const response = await getImage(imageId, expectedSha256)
      if (requestRevision !== revision) return
      image.value = response
      status.value = 'ready'
    } catch (cause) {
      if (requestRevision !== revision) return
      const failure = getRequestError(cause, '暂时无法查看原影像，请关闭预览后再试。', 'preview')
      if (failure.kind === 'cancelled' || failure.notified) {
        close()
        return
      }
      status.value = 'error'
      error.value = failure.message
    }
  }

  function close(): void {
    revision += 1
    visible.value = false
    image.value = null
    status.value = 'idle'
    error.value = null
  }

  return { view, open, close }
}
