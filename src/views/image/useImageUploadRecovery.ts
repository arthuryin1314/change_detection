import { computed, readonly, shallowRef } from 'vue'
import { beginImageUpload, cancelImageUpload, getImageUpload } from '@/api/image/uploads'
import { useImageCatalogStore } from '@/stores/imageCatalog'
import { useUsersStore } from '@/stores/users'
import type { ImageUploadDraft, ImageUploadSession } from '@/types/image/uploads'
import { getRequestError } from '@/utils/http/apiError'
import { forgetImageUploadDraft, saveImageUploadDraft } from './imageUploadDrafts'

export function useImageUploadRecovery(signal: AbortSignal, onDraftsChanged: () => void) {
  const users = useUsersStore()
  const catalog = useImageCatalogStore()
  const draft = shallowRef<ImageUploadDraft | null>(null)
  const receipt = shallowRef<ImageUploadSession | null>(null)
  const checking = shallowRef(false)
  const error = shallowRef('')
  const status = computed(() => receipt.value?.status ?? 'unknown')
  const message = computed(() => {
    if (checking.value) return '正在查询本次上传状态。'
    if (draft.value === null) return ''
    const { fileName } = draft.value.upload
    switch (receipt.value?.status) {
    case 'uploading':
      return `本次上传已收到 ${receipt.value.uploadedChunks.length}/${receipt.value.totalChunks} 个分片。继续时只补传缺少的分片。`
    case 'awaiting_confirmation':
      return '分片已收齐，请核对资料后确认保存，无需重新选择文件。'
    case 'processing':
      return '服务器已接手，正在保存影像。稍后可查看本次上传状态。'
    case 'saved':
      if (receipt.value.resultState === 'deleted') return `本次上传保存的影像（编号 ${receipt.value.resultImageId}）已删除。`
      if (receipt.value.resultState === 'replaced') return `本次上传已保存。影像（编号 ${receipt.value.resultImageId}）的原图后来已被替换。`
      return `影像已保存（编号 ${receipt.value.resultImageId}）。`
    case 'cancelled':
      return '本次上传已取消。'
    case 'expired':
      return '本次上传已过期，服务器确认未保存。已保留资料，请选择 TIFF 后重新上传。'
    default:
      return `尚未确认本次上传结果。可查看状态，或用原文件 ${fileName} 继续同一次上传。`
    }
  })

  function load(value: ImageUploadDraft | null): void {
    draft.value = value
    receipt.value = null
    checking.value = false
    error.value = ''
  }

  function remember(value: ImageUploadDraft): void {
    signal.throwIfAborted()
    const owner = users.userInfo?.id
    if (!users.token || owner === undefined) throw new Error('暂时无法确认当前账号，请重新登录后再上传。')
    saveImageUploadDraft(owner, value)
    const previous = draft.value
    if (previous?.upload.uploadId !== value.upload.uploadId) {
      if (previous !== null && status.value === 'expired') forgetImageUploadDraft(owner, previous.upload.uploadId)
      receipt.value = null
    }
    error.value = ''
    draft.value = value
    onDraftsChanged()
  }

  function apply(value: ImageUploadSession | null, savedByRequest = false): void {
    const current = draft.value
    if (signal.aborted || current === null || (value !== null && current.upload.uploadId !== value.uploadId)) return
    const previous = receipt.value
    receipt.value = value
    error.value = ''
    if (value?.status !== 'saved' && value?.status !== 'cancelled') return
    const owner = users.userInfo?.id
    if (owner !== undefined) forgetImageUploadDraft(owner, current.upload.uploadId)
    if (!savedByRequest && value.status === 'saved' && previous?.status !== 'saved') {
      const change = value.resultState === 'deleted' ? 'deleted'
        : value.resultState === 'replaced' || current.upload.purpose === 'replace' ? 'replaced' : 'created'
      catalog.notify(value.resultImageId, change)
    }
    onDraftsChanged()
  }

  async function cancel(current: ImageUploadDraft, requestSignal: AbortSignal): Promise<ImageUploadSession> {
    try {
      return await cancelImageUpload(current.upload, requestSignal)
    } catch (cause) {
      if (getRequestError(cause).status !== 404) throw cause
      // Cancel the same number even when the original begin request never arrived.
      requestSignal.throwIfAborted()
      await beginImageUpload(current.upload, requestSignal)
      requestSignal.throwIfAborted()
      return cancelImageUpload(current.upload, requestSignal)
    }
  }

  async function read(action: 'check' | 'cancel', requestSignal: AbortSignal): Promise<void> {
    const current = draft.value
    if (current === null || checking.value || requestSignal.aborted) return
    checking.value = true
    error.value = ''
    try {
      const result = await (action === 'check'
        ? getImageUpload(current.upload, requestSignal)
        : cancel(current, requestSignal))
      if (!requestSignal.aborted && draft.value?.upload.uploadId === current.upload.uploadId) apply(result)
    } catch (cause) {
      if (requestSignal.aborted || draft.value?.upload.uploadId !== current.upload.uploadId) return
      const failure = getRequestError(cause, '暂时无法确认本次上传的状态，请稍后再查。', 'upload')
      if (!failure.notified && failure.kind !== 'cancelled') error.value = failure.message
    } finally {
      if (!requestSignal.aborted && draft.value?.upload.uploadId === current.upload.uploadId) checking.value = false
    }
  }

  return { draft: readonly(draft), checking: readonly(checking), error: readonly(error), status, message, load, remember, apply, read }
}
