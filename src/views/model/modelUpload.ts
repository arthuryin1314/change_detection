import { computed, onScopeDispose, reactive, shallowRef, watch } from 'vue'
import { getModelUploadReceipt, resolveModelUploadReceipt, uploadModelPackage } from '@/api/model/catalog'
import { useUsersStore } from '@/stores/users'
import type { ModelRecord, ModelUploadReceiptTarget, ModelUploadResult } from '@/types/model/catalog'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import { createRequestId } from '@/utils/http/requestId'
import { normalizeModelMetadata, type ModelMetadataField } from './modelMetadata'

type UploadField = ModelMetadataField | 'file'
type UploadError = { field?: UploadField; message: string }
type Submission = ModelUploadReceiptTarget & { data: FormData }
const notAcceptedMessage = '平台确认本次上传未受理。已填信息和模型包仍保留，可以重新上传。'

export function useModelUpload(
  model: ModelRecord | null,
  canManage: () => boolean,
  accepted: () => void,
  forbidden: () => void,
) {
  const users = useUsersStore()
  const session = users.sessionVersion
  const lifetime = new AbortController()
  const draft = reactive({ name: '', description: '', tags: '' })
  const file = shallowRef<File | null>(null)
  const error = shallowRef<UploadError | null>(null)
  const result = shallowRef<ModelUploadResult | null>(null)
  const checking = shallowRef(false)
  const transferring = shallowRef(false)
  const uploadElapsed = shallowRef<number>()
  const transfer = shallowRef<{ loaded: number; total?: number }>({ loaded: 0 })
  const pending = shallowRef<{ submission: Submission; rejection?: UploadError } | null>(null)
  const notFound = shallowRef(false)
  const resolutionStarted = shallowRef(false)
  const cancelling = shallowRef(false)
  const pendingReceipt = computed(() => pending.value !== null)
  const full = computed(() => transfer.value.total !== undefined && transfer.value.total > 0 && transfer.value.loaded >= transfer.value.total)
  const canResolve = computed(() => notFound.value || resolutionStarted.value)
  const canReplay = computed(() => notFound.value && pending.value?.rejection === undefined && !resolutionStarted.value && !cancelling.value
    && transfer.value.total !== undefined && !full.value)
  let uploadController: AbortController | undefined

  const current = () => !lifetime.signal.aborted && session === users.sessionVersion
  function stop(): void {
    lifetime.abort()
    uploadController?.abort()
  }
  watch(() => users.sessionVersion, stop, { flush: 'sync' })
  onScopeDispose(stop)
  watch(() => transferring.value || pendingReceipt.value, (locked, _, cleanup) => {
    if (!locked || typeof window === 'undefined') return
    function warnBeforeLeaving(event: BeforeUnloadEvent): void {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeLeaving)
    cleanup(() => window.removeEventListener('beforeunload', warnBeforeLeaving))
  })

  function selectFile(selected: File | null): void {
    if (transferring.value || pending.value !== null) return
    file.value = selected
    error.value = null
  }

  function fieldError(field: UploadField): string | undefined {
    return error.value?.field === field ? error.value.message : undefined
  }

  function confirm(receipt: ModelUploadResult): void {
    result.value = receipt
    pending.value = null
    error.value = null
    accepted()
  }

  function endPending(message: string, rejection?: UploadError): void {
    pending.value = null
    error.value = rejection ?? { message }
  }

  async function checkReceipt(resolve = false): Promise<void> {
    if (pending.value === null || checking.value || !canManage() || !current()) return
    const { submission, rejection } = pending.value
    if (resolve) resolutionStarted.value = true
    checking.value = true
    notFound.value = false
    try {
      const receipt = resolve
        ? await resolveModelUploadReceipt(submission, lifetime.signal)
        : await getModelUploadReceipt(submission, lifetime.signal)
      if (!current()) return
      if (receipt === null) endPending(notAcceptedMessage, rejection)
      else confirm(receipt)
    } catch (cause) {
      if (!current()) return
      const failure = getRequestError(cause, '暂时无法读取受理结果，请稍后再查。')
      if (failure.notified || failure.kind === 'cancelled') return
      if (failure.data?.error_code === 'MODEL_UPLOAD_SUBMISSION_NOT_FOUND') {
        notFound.value = true
        error.value = { message: '暂未查到受理记录。请保留此页面，稍后再查。已填信息和模型包仍保留。' }
      } else if (failure.data?.error_code === 'MODEL_UPLOAD_SUBMISSION_NOT_ACCEPTED') {
        endPending(notAcceptedMessage, rejection)
      } else if (failure.data?.error_code === 'MODEL_UPLOAD_SUBMISSION_DELETED') {
        endPending(failure.message)
      } else {
        error.value = { message: `${failure.message.replace(/[。！]$/, '')}。请保留此页面，稍后核对受理结果。` }
      }
      if (failure.status === 403) forbidden()
    } finally {
      checking.value = false
    }
  }

  function cancelTransfer(): void {
    if (!transferring.value || full.value || cancelling.value) return
    cancelling.value = true
    uploadController?.abort()
  }

  async function replay(): Promise<void> {
    if (pending.value === null || !canReplay.value || checking.value || transferring.value || !canManage() || !current()) return
    await send(pending.value.submission, true)
  }

  async function upload(): Promise<void> {
    if (transferring.value || !canManage() || result.value !== null || pending.value !== null || !current()) return
    if (file.value === null) {
      error.value = { field: 'file', message: '请选择模型 ZIP 文件' }
      return
    }
    const data = new FormData()
    data.append('file', file.value)
    if (model === null) {
      const validation = normalizeModelMetadata(draft)
      if (!validation.valid) {
        error.value = { field: validation.field, message: validation.error }
        return
      }
      data.append('model_name', validation.metadata.model_name)
      data.append('description', validation.metadata.description)
      data.append('tags', JSON.stringify(validation.metadata.tags))
    } else {
      data.append('model_id', String(model.id))
    }
    await send({ submissionId: createRequestId(), modelId: model?.id ?? null, data }, false)
  }

  async function send(submission: Submission, replaying: boolean): Promise<void> {
    const controller = new AbortController()
    uploadController = controller
    transferring.value = true
    pending.value = null
    notFound.value = false
    resolutionStarted.value = false
    transfer.value = { loaded: 0 }
    uploadElapsed.value = undefined
    error.value = null
    const startedAt = performance.now()
    try {
      const receipt = await uploadModelPackage(submission.data, submission, {
        signal: controller.signal,
        onUploadProgress: ({ loaded, total }) => {
          if (current() && !controller.signal.aborted) {
            transfer.value = total === undefined ? { loaded } : { loaded, total }
            if (full.value && uploadElapsed.value === undefined) uploadElapsed.value = (performance.now() - startedAt) / 1000
          }
        },
      })
      if (current()) confirm(receipt)
    } catch (cause) {
      if (!current()) return
      const failure = getRequestError(cause, '模型包上传失败，请稍后点“重试上传”。', 'upload')
      if (failure.notified || failure.kind === 'session-expired') return
      if (failure.data?.error_code === 'MODEL_UPLOAD_SUBMISSION_CONFLICT') {
        error.value = { message: failure.message }
        return
      }
      const missing = failure.data?.missing_items?.filter(item => typeof item === 'string') ?? []
      const field = failure.data?.field
      let reportedError: UploadError
      if (missing.length > 0) {
        reportedError = { field: 'file', message: `模型包缺少 ${missing.join('、')}。已填信息仍保留，请按路径补齐后重新打包上传。manifest.yml 和 environment.yml 须放在 ZIP 最外层。` }
      } else if (field === 'file' || (model === null && (field === 'model_name' || field === 'description' || field === 'tags'))) {
        reportedError = { field, message: failure.message }
      } else {
        reportedError = { message: failure.message }
      }
      if (replaying || cancelling.value || isWriteOutcomeUnconfirmed(failure)
        || (failure.status !== undefined && failure.status >= 500)) {
        transferring.value = false
        pending.value = replaying && failure.status === 422 ? { submission, rejection: reportedError } : { submission }
        error.value = { message: cancelling.value
          ? '已停止本地传输，正在核对服务器是否已受理。'
          : '暂时无法确认模型包是否已受理，正在按本次提交编号核对。请保留此页面。' }
        await checkReceipt()
        if (current() && cancelling.value && notFound.value) await checkReceipt(true)
      } else {
        error.value = reportedError
      }
      if (failure.status === 403) forbidden()
    } finally {
      transferring.value = false
      cancelling.value = false
      uploadController = undefined
    }
  }

  return {
    draft, file, error, result, checking, transferring, transfer, uploadElapsed, pendingReceipt, full, cancelling,
    canResolve, canReplay, selectFile, fieldError, checkReceipt, cancelTransfer, replay, upload,
  }
}
