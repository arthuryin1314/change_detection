import { computed, onScopeDispose, shallowRef, watch } from 'vue'
import { isAxiosError } from 'axios'
import type { SmsRequestResult } from '@/types/auth/authentication'
import type { SmsProof } from '@/types/common'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import type { ApiErrorPayload } from '@/utils/http/apiError'
import { useAuthSubmit } from './useAuthSubmit'

interface SmsErrorPayload extends ApiErrorPayload {
  data?: { error_code?: string; retry_after?: number }
}

export function usePhoneSms(
  phone: () => string,
  sendSms: (phone: string) => Promise<SmsRequestResult>,
  session: () => number,
  showFieldError: (field: string | undefined, message: string) => boolean,
) {
  const code = shallowRef('')
  const receipt = shallowRef<SmsRequestResult>()
  const { submitting: sending, run, invalidate: cancelSend } = useAuthSubmit()
  const remainingSeconds = shallowRef(0)
  const requestError = shallowRef<{ message: string; onlyWhileWaiting: boolean }>()
  const error = computed(() => {
    const feedback = requestError.value
    if (!feedback || (feedback.onlyWhileWaiting && remainingSeconds.value === 0)) return ''
    return feedback.message
  })
  const codeError = shallowRef('')
  const hasRequestedCode = shallowRef(false)
  let countdown: ReturnType<typeof setInterval> | undefined

  function stopCountdown() {
    clearInterval(countdown)
    remainingSeconds.value = 0
  }

  function startCountdown(seconds: number) {
    stopCountdown()
    if (seconds <= 0) return
    const startedAt = Date.now()
    remainingSeconds.value = seconds
    countdown = setInterval(() => {
      remainingSeconds.value = Math.max(0, seconds - Math.floor((Date.now() - startedAt) / 1000))
      if (remainingSeconds.value === 0) stopCountdown()
    }, 1000)
  }

  function clearReceipt() {
    code.value = ''
    receipt.value = undefined
    codeError.value = ''
  }

  function reset() {
    cancelSend()
    clearReceipt()
    requestError.value = undefined
    hasRequestedCode.value = false
    stopCountdown()
  }

  watch(() => [phone(), session()], reset, { flush: 'sync' })
  watch(code, () => { codeError.value = '' }, { flush: 'sync' })
  onScopeDispose(reset)

  const sendLabel = computed(() => {
    if (remainingSeconds.value > 0) return `${remainingSeconds.value} 秒后重发`
    return hasRequestedCode.value ? '重新获取' : '获取验证码'
  })
  const sendDisabled = computed(() => sending.value || remainingSeconds.value > 0)

  function showError(cause: unknown, action: 'send' | 'submit', fallback: string, unconfirmed?: string) {
    if (!isAxiosError<SmsErrorPayload>(cause)) throw cause
    const details = cause.response?.data?.data
    const retryAfter = details?.retry_after
    const failure = getRequestError(cause, fallback)
    if (failure.notified || failure.kind === 'cancelled') return
    const errorCode = failure.data?.error_code
    let message = failure.message
    if (failure.kind === 'server' && errorCode === 'reapply') {
      message = failure.publicReason ?? '系统出现故障，请联系开发人员。如需再次提交，请重新获取短信验证码。'
    } else if (isWriteOutcomeUnconfirmed(failure)) {
      const reason = failure.kind === 'server' ? `${failure.message}。` : ''
      if (action === 'send') {
        message = `${reason}暂时无法确认短信是否已发出。请核对手机号，仍未收到短信时点“重新获取”。`
      } else if (unconfirmed !== undefined) {
        message = failure.publicReason ?? `${reason}${unconfirmed}`
      }
    }

    if (typeof retryAfter === 'number' && Number.isFinite(retryAfter) && retryAfter > 0) {
      startCountdown(Math.ceil(retryAfter))
    }
    if (errorCode === 'reapply' || (action === 'send' && errorCode !== 'wait')) clearReceipt()
    if (errorCode === 'incorrect_code') {
      codeError.value = message
    } else if (!showFieldError(failure.data?.field, message)) {
      requestError.value = { message, onlyWhileWaiting: errorCode === 'wait' }
    }
  }

  async function send(validatePhone: () => Promise<boolean> | undefined) {
    if (sendDisabled.value) return
    await run(async isCurrent => {
      const valid = await validatePhone()
      if (!valid || !isCurrent()) return
      requestError.value = undefined
      codeError.value = ''
      try {
        const result = await sendSms(phone())
        if (!isCurrent()) return
        clearReceipt()
        receipt.value = result
        startCountdown(result.retry_after)
      } catch (cause) {
        if (isCurrent()) showError(cause, 'send', '短信发送失败，请重新获取验证码')
      } finally {
        if (isCurrent()) hasRequestedCode.value = true
      }
    })
  }

  function validateCode(): SmsProof | undefined {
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

  return { code, receipt, sending, error, codeError, sendLabel, sendDisabled, send, validateCode, showError, clearReceipt, cancelSend }
}
