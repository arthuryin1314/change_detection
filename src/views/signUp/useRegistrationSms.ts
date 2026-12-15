import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { isAxiosError } from 'axios'
import { sendRegistrationSms } from '@/api/users'
import type { RegisterPayload, RegistrationSmsResult } from '@/types/user'
import { getApiErrorMessage } from '@/utils/apiError'
import type { ApiErrorPayload } from '@/utils/apiError'

interface RegistrationErrorPayload extends ApiErrorPayload {
  data?: { error_code?: string; retry_after?: number }
}

export function useRegistrationSms(phone: () => string) {
  const code = shallowRef('')
  const receipt = shallowRef<RegistrationSmsResult>()
  const sending = shallowRef(false)
  const remainingSeconds = shallowRef(0)
  const requestError = shallowRef<{ message: string; onlyWhileWaiting: boolean }>()
  const error = computed(() => {
    const feedback = requestError.value
    if (!feedback || (feedback.onlyWhileWaiting && remainingSeconds.value === 0)) return ''
    return feedback.message
  })
  const codeError = shallowRef('')
  const hasRequestedCode = shallowRef(false)
  let phoneVersion = 0
  let countdown: ReturnType<typeof setInterval> | undefined

  function stopCountdown() {
    clearInterval(countdown)
    remainingSeconds.value = 0
  }

  function startCountdown(seconds: number) {
    stopCountdown()
    if (seconds <= 0) return
    const deadline = Date.now() + seconds * 1000
    remainingSeconds.value = seconds
    countdown = setInterval(() => {
      remainingSeconds.value = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
      if (remainingSeconds.value === 0) stopCountdown()
    }, 1000)
  }

  function clearReceipt() {
    code.value = ''
    receipt.value = undefined
    codeError.value = ''
  }

  function reset() {
    phoneVersion += 1
    clearReceipt()
    requestError.value = undefined
    hasRequestedCode.value = false
    sending.value = false
    stopCountdown()
  }

  watch(phone, reset, { flush: 'sync' })
  watch(code, () => { codeError.value = '' }, { flush: 'sync' })
  onScopeDispose(reset)

  const sendLabel = computed(() => {
    if (remainingSeconds.value > 0) return `${remainingSeconds.value} 秒后重发`
    return hasRequestedCode.value ? '重新获取' : '获取验证码'
  })
  const sendDisabled = computed(() => sending.value || remainingSeconds.value > 0)

  function showError(cause: unknown, action: 'send' | 'register') {
    if (!isAxiosError<RegistrationErrorPayload>(cause)) throw cause
    const details = cause.response?.data?.data
    const errorCode = details?.error_code
    const retryAfter = details?.retry_after
    const fallback = action === 'send' ? '短信发送失败，请重试' : '注册失败，请重试'
    const message = getApiErrorMessage(cause.response ? cause : null, fallback)

    if (typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter > 0) {
      startCountdown(Math.ceil(retryAfter))
    }
    if (errorCode === 'reapply' || (action === 'send' && errorCode !== 'wait')) clearReceipt()
    if (errorCode === 'incorrect_code') {
      codeError.value = message
    } else {
      requestError.value = { message, onlyWhileWaiting: errorCode === 'wait' }
    }
  }

  async function send() {
    if (sendDisabled.value) return
    const version = phoneVersion
    sending.value = true
    requestError.value = undefined
    codeError.value = ''
    try {
      const result = await sendRegistrationSms(phone())
      if (version !== phoneVersion) return
      clearReceipt()
      receipt.value = result
      startCountdown(result.retry_after)
    } catch (cause) {
      if (version === phoneVersion) showError(cause, 'send')
    } finally {
      if (version === phoneVersion) {
        hasRequestedCode.value = true
        sending.value = false
      }
    }
  }

  function validateCode(): Pick<RegisterPayload, 'request_id' | 'code'> | undefined {
    if (!receipt.value) {
      if (!error.value) codeError.value = '请先获取短信验证码'
      return
    }
    if (!/^[0-9]{6}$/.test(code.value)) {
      codeError.value = '请输入 6 位数字验证码'
      return
    }
    codeError.value = ''
    requestError.value = undefined
    return { request_id: receipt.value.request_id, code: code.value }
  }

  return { code, receipt, sending, error, codeError, sendLabel, sendDisabled, send, validateCode, showError }
}
