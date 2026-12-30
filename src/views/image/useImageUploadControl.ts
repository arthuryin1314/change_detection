import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { getRequestError } from '@/utils/http/apiError'
import type { useImageUploadRecovery } from './useImageUploadRecovery'

const STATUS_INTERVAL_MS = 1000

type UploadControlOptions = {
  isOpen: () => boolean
  isSubmitting: () => boolean
  isSaving: () => boolean
  file: () => File | undefined
  signal: () => AbortSignal
  continueTransfer: () => Promise<void>
}

export function useImageUploadControl(recovery: ReturnType<typeof useImageUploadRecovery>, options: UploadControlOptions) {
  const browser = typeof window === 'undefined' ? undefined : window
  const offline = shallowRef(browser?.navigator.onLine === false)
  const connectionRestored = shallowRef(false)
  const interrupted = shallowRef<{ uploadId: string; file: File } | null>(null)
  const pauseOnReconnect = shallowRef<string | null>(null)
  const notice = computed(() => {
    if (pauseOnReconnect.value !== null) return '本页已停止传输。网络恢复后将向服务器确认暂停。'
    if (interrupted.value !== null) return '网络已断开。请保留本页，连接恢复后将核对已传部分并继续上传。'
    return offline.value && options.isOpen() ? '网络已断开，暂时无法核对上传状态。' : ''
  })
  let attempt: { controller: AbortController; file: File | undefined } | null = null

  function start(file: File | undefined): AbortController {
    const controller = new AbortController()
    interrupted.value = null
    attempt = { controller, file }
    return controller
  }

  function finish(controller: AbortController): void {
    if (attempt?.controller === controller) attempt = null
  }

  function reset(): void {
    attempt?.controller.abort()
    attempt = null
    interrupted.value = null
    pauseOnReconnect.value = null
    connectionRestored.value = false
  }

  function interruptTransfer(): boolean {
    const { status, draft } = recovery
    if (attempt === null || attempt.file === undefined || draft.value === null || options.isSaving()
      || !['unknown', 'uploading', 'awaiting_confirmation'].includes(status.value)) return false
    connectionRestored.value = false
    interrupted.value = { uploadId: draft.value.upload.uploadId, file: attempt.file }
    attempt.controller.abort()
    return true
  }

  function handleOffline(): void {
    offline.value = true
    connectionRestored.value = false
    interruptTransfer()
  }

  function recordNetworkFailure(error: unknown): boolean {
    return getRequestError(error).kind === 'network' && interruptTransfer()
  }

  async function pause(): Promise<void> {
    const { draft } = recovery
    if (draft.value === null || recovery.checking.value) return
    interrupted.value = null
    attempt?.controller.abort()
    if (offline.value) {
      pauseOnReconnect.value = draft.value.upload.uploadId
      return
    }
    pauseOnReconnect.value = null
    await recovery.read('pause', options.signal())
  }

  async function cancel(): Promise<void> {
    interrupted.value = null
    pauseOnReconnect.value = null
    attempt?.controller.abort()
    await recovery.read('cancel', options.signal())
  }

  watch(recovery.status, status => {
    if (['paused', 'processing', 'cancelled', 'expired', 'saved'].includes(status)) {
      interrupted.value = null
      pauseOnReconnect.value = null
      if (status !== 'processing') attempt?.controller.abort()
    }
  }, { flush: 'sync' })

  watch(options.file, file => {
    if (interrupted.value !== null && interrupted.value.file !== file) interrupted.value = null
  })

  watch([offline, options.isSubmitting, recovery.checking, connectionRestored], ([isOffline, submitting, checking, restored]) => {
    if (isOffline || submitting || checking || !options.isOpen() || options.signal().aborted) return
    const uploadId = recovery.draft.value?.upload.uploadId
    if (pauseOnReconnect.value !== null && pauseOnReconnect.value === uploadId) {
      void pause()
    } else if (restored && interrupted.value !== null) {
      const previous = interrupted.value
      interrupted.value = null
      if (previous.uploadId === uploadId && previous.file === options.file()) void options.continueTransfer()
    }
  })

  watch(options.isOpen, (isOpen, _, cleanup) => {
    if (!isOpen || browser === undefined) return
    offline.value = !browser.navigator.onLine
    function handleOnline(): void {
      offline.value = false
      connectionRestored.value = true
      if (interrupted.value === null && pauseOnReconnect.value === null) void recovery.read('check', options.signal(), true)
    }
    browser.addEventListener('offline', handleOffline)
    browser.addEventListener('online', handleOnline)
    cleanup(() => {
      browser.removeEventListener('offline', handleOffline)
      browser.removeEventListener('online', handleOnline)
    })
  }, { immediate: true })

  watch([options.isOpen, () => recovery.draft.value?.upload.uploadId, recovery.status], ([open, uploadId, status], _, cleanup) => {
    if (!open || uploadId === undefined || browser === undefined || ['saved', 'cancelled', 'expired'].includes(status)) return
    const controller = new AbortController()
    const signal = AbortSignal.any([options.signal(), controller.signal])
    let reading = false
    const timer = setInterval(async () => {
      if (signal.aborted || offline.value || reading) return
      reading = true
      try {
        if (await recovery.read('check', signal, true) && interrupted.value !== null) connectionRestored.value = true
      } finally {
        reading = false
      }
    }, STATUS_INTERVAL_MS)
    cleanup(() => {
      clearInterval(timer)
      controller.abort()
    })
  })

  watch(() => options.isOpen() && (options.isSubmitting() || recovery.status.value === 'awaiting_confirmation'
    || interrupted.value !== null || pauseOnReconnect.value !== null)
    && !['processing', 'saved', 'cancelled', 'expired'].includes(recovery.status.value), (warn, _, cleanup) => {
    if (!warn || browser === undefined) return
    function warnBeforeLeaving(event: BeforeUnloadEvent): void {
      event.preventDefault()
      event.returnValue = ''
    }
    browser.addEventListener('beforeunload', warnBeforeLeaving)
    cleanup(() => browser.removeEventListener('beforeunload', warnBeforeLeaving))
  })
  onScopeDispose(reset)

  return { offline, notice, start, finish, reset, pause, cancel, recordNetworkFailure }
}
