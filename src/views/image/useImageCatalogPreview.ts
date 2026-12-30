import { onDeactivated, onScopeDispose, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useRoute, useRouter } from 'vue-router'
import { getImageDetails } from '@/api/image/catalog'
import { useUsersStore } from '@/stores/users'
import type { ImageRecord } from '@/types/image/catalog'
import { getRequestError } from '@/utils/http/apiError'

export function useImageCatalogPreview() {
  const route = useRoute()
  const router = useRouter()
  const users = useUsersStore()
  const image = shallowRef<ImageRecord | null>(null)
  const visible = shallowRef(false)
  const loading = shallowRef(false)
  const error = shallowRef<string | null>(null)
  let request: AbortController | null = null

  function close(): void {
    request?.abort()
    request = null
    visible.value = false
    image.value = null
    error.value = null
    loading.value = false
  }

  function open(record: ImageRecord): void {
    close()
    image.value = record
    visible.value = true
  }

  watch([() => route.name, () => route.query.imageId, () => route.query.imageVersion], ([name, rawId, version]) => {
    if (name !== 'Database' || typeof rawId !== 'string' || !/^[1-9]\d*$/.test(rawId) || !users.token) return
    const id = Number(rawId)
    if (!Number.isSafeInteger(id) || Array.isArray(version)) return

    close()
    const controller = new AbortController()
    const { signal } = controller
    request = controller
    const session = users.sessionVersion
    const isCurrent = () => !signal.aborted && session === users.sessionVersion
    visible.value = true
    loading.value = true

    // Consume the jump even if the preview closes before the image details arrive.
    const query = { ...route.query }
    delete query.imageId
    delete query.imageVersion
    void router.replace({ name: 'Database', query, hash: route.hash }).catch(cause => {
      if (isCurrent() && route.name === 'Database' && route.query.imageId === rawId) {
        ElMessage.warning(getRequestError(cause, '影像预览已打开，页面地址暂未更新。').message)
      }
    })

    void getImageDetails(id, undefined, { signal, silentError: true }).then(record => {
      if (!isCurrent()) return
      if (version != null && record.content_version !== version) {
        error.value = '这张影像的原图已替换，请重新打开消息或在影像列表中查看。'
      } else {
        image.value = record
      }
    }).catch(cause => {
      if (isCurrent()) {
        error.value = getRequestError(cause, '暂时无法打开这张影像，请在影像列表中核对。', 'image-preview').message
      }
    }).finally(() => {
      if (!isCurrent()) return
      request = null
      loading.value = false
    })
  }, { immediate: true })

  watch(() => users.sessionVersion, close, { flush: 'sync' })
  onDeactivated(close)
  onScopeDispose(close)

  return { image, visible, loading, error, open, close }
}
