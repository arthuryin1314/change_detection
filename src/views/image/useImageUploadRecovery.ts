import { computed, readonly, shallowRef } from 'vue'
import { beginImageUpload, cancelImageUpload, getImageUpload, setImageUploadPaused } from '@/api/image/uploads'
import { useImageCatalogStore } from '@/stores/imageCatalog'
import { useUsersStore } from '@/stores/users'
import type { ImageUploadDraft, ImageUploadSession } from '@/types/image/uploads'
import { getRequestError } from '@/utils/http/apiError'
import { forgetImageUploadDraft, saveImageUploadDraft } from './imageUploadDrafts'

export const imageSavedNextSteps = '可离开本页，稍后从影像库查看，或直接开始地物识别。'

export function useImageUploadRecovery(signal: AbortSignal, onDraftsChanged: () => void) {
  const users = useUsersStore()
  const catalog = useImageCatalogStore()
  const draft = shallowRef<ImageUploadDraft | null>(null)
  const receipt = shallowRef<ImageUploadSession | null>(null)
  const checking = shallowRef(false)
  const error = shallowRef('')
  let readSequence = 0
  const status = computed(() => receipt.value?.status ?? 'unknown')
  const message = computed(() => {
    if (checking.value) return '正在查询本次上传状态。'
    if (draft.value === null) return ''
    const { fileName } = draft.value.upload
    switch (receipt.value?.status) {
    case 'uploading':
      return '继续时只补传缺少的分片。关闭页面会停止本页传输。'
    case 'paused':
      return '上传已暂停。准备好后请手动点“继续上传”。'
    case 'awaiting_confirmation':
      return '分片已收齐，传输已完成，等待保存确认。请暂时留在本页，核对资料后确认保存。'
    case 'processing':
      return '服务器已接手，正在保存影像。可以离开本页，稍后从“找回上传”查看结果。'
    case 'saved':
      if (receipt.value.resultState === 'deleted') return `本次上传保存的影像（编号 ${receipt.value.resultImageId}）已删除。`
      if (receipt.value.resultState === 'replaced') return `本次上传已保存。影像（编号 ${receipt.value.resultImageId}）的原图后来已被替换。`
      return `影像已保存（编号 ${receipt.value.resultImageId}）。${imageSavedNextSteps}`
    case 'cancelled':
      return '本次上传已取消。'
    case 'expired':
      return draft.value.upload.purpose === 'replace'
        ? '本次上传已过期，服务器确认未保存。已保留资料，可核对原图后重新替换，或作为新影像上传。'
        : '本次上传已过期，服务器确认未保存。已保留资料，请选择 TIFF 后重新上传。'
    default:
      return `尚未确认本次上传结果。可查看状态，或用原文件 ${fileName} 继续同一次上传。`
    }
  })

  function load(value: ImageUploadDraft | null): void {
    readSequence += 1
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

  function trackTransfer() {
    let lastTransferReceipt: ImageUploadSession | undefined

    function applyProgress(value: ImageUploadSession): void {
      lastTransferReceipt = value
      const current = receipt.value
      // 分片回执可能晚于已确认更多字节的查询。查询本身仍可反映服务端清空分片后的进度。
      if (current?.status === 'processing'
        || (current !== null && value.uploadedBytes < current.uploadedBytes)) return
      apply(value)
    }

    function applyResult(value: ImageUploadSession | null, savedByRequest: boolean): void {
      // 传输流程结束时可能原样返回最后一次进度回执。
      if (value !== lastTransferReceipt) apply(value, savedByRequest)
    }

    return { applyProgress, applyResult }
  }

  async function change(current: ImageUploadDraft, action: 'pause' | 'cancel', requestSignal: AbortSignal): Promise<ImageUploadSession> {
    const send = () => action === 'pause'
      ? setImageUploadPaused(current.upload, true, requestSignal)
      : cancelImageUpload(current.upload, requestSignal)
    try {
      return await send()
    } catch (cause) {
      if (getRequestError(cause).status !== 404) throw cause
      if (current.upload.purpose === 'replace' && current.upload.targetImageVersion === undefined) {
        throw new Error('这条上传记录未确认目标原图。请从影像列表重新打开编辑，或作为新影像上传。', { cause })
      }
      // Use the same number even when the first begin request never arrived.
      requestSignal.throwIfAborted()
      await beginImageUpload(current.upload, requestSignal)
      requestSignal.throwIfAborted()
      return send()
    }
  }

  async function read(action: 'check' | 'pause' | 'cancel', requestSignal: AbortSignal, quiet = false): Promise<boolean> {
    const current = draft.value
    if (current === null || checking.value || requestSignal.aborted) return false
    const sequence = ++readSequence
    const before = receipt.value
    const isCurrent = () => !requestSignal.aborted && sequence === readSequence && draft.value?.upload.uploadId === current.upload.uploadId
    if (!quiet) {
      checking.value = true
      error.value = ''
    }
    try {
      const result = await (action === 'check'
        ? getImageUpload(current.upload, requestSignal)
        : change(current, action, requestSignal))
      // Ignore a query that started before a newer acknowledgement from the active transfer.
      if (!isCurrent()) return false
      if (result === null && before !== null) return false
      if (action !== 'check' || before === receipt.value) apply(result)
      return true
    } catch (cause) {
      if (!quiet && isCurrent()) {
        const failure = getRequestError(cause, '暂时无法确认本次上传的状态，请稍后再查。', 'upload')
        if (!failure.notified && failure.kind !== 'cancelled') {
          error.value = action === 'cancel'
            ? '暂时无法确认是否已取消。已保留本次上传编号，网络可用后会继续核对。'
            : failure.message
        }
      }
      return false
    } finally {
      if (!quiet && isCurrent()) checking.value = false
    }
  }

  return {
    draft: readonly(draft), receipt: computed(() => receipt.value), checking: readonly(checking), error: readonly(error),
    status, message, load, remember, trackTransfer, read,
  }
}
