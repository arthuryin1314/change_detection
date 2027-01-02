import { onScopeDispose, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { isAxiosError } from 'axios'
import { deleteUser, previewAccountClosure } from '@/api/user/accounts'
import { useUsersStore } from '@/stores/users'
import type { AccountClosurePreview } from '@/types/user/accounts'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import { redirectToLogin } from '@/utils/http/request'

export function accountClosure({ verifySession, clearVerification }: {
  verifySession: (sessionVersion: number) => Promise<void>
  clearVerification: () => void
}) {
  const users = useUsersStore()
  const visible = shallowRef(false)
  const checking = shallowRef(false)
  const submitting = shallowRef(false)
  const preview = shallowRef<AccountClosurePreview | null>(null)
  const message = shallowRef('')
  let previewController: AbortController | null = null

  function reset() {
    previewController?.abort()
    previewController = null
    visible.value = false
    checking.value = false
    submitting.value = false
    preview.value = null
    message.value = ''
  }

  watch(() => users.sessionVersion, reset, { flush: 'sync' })
  onScopeDispose(reset)

  function close() {
    if (!submitting.value) reset()
  }

  function isCurrentSession(sessionVersion: number) {
    if (sessionVersion !== users.sessionVersion) return false
    if (users.isBrowserSessionCurrent()) return true
    void redirectToLogin(sessionVersion)
    return false
  }

  async function refresh() {
    if (!visible.value || checking.value || submitting.value) return
    const sessionVersion = users.sessionVersion
    if (!isCurrentSession(sessionVersion)) return
    const controller = new AbortController()
    previewController = controller
    checking.value = true
    preview.value = null
    message.value = ''
    try {
      const result = await previewAccountClosure(controller.signal)
      if (!controller.signal.aborted && isCurrentSession(sessionVersion)) preview.value = result
    } catch (error) {
      if (!isAxiosError(error)) throw error
      if (controller.signal.aborted || !isCurrentSession(sessionVersion)) return
      const failure = getRequestError(error, '暂时无法核对注销状态，请刷新状态。')
      if (failure.kind !== 'cancelled' && !failure.notified) message.value = failure.message
    } finally {
      if (previewController === controller) {
        previewController = null
        checking.value = false
      }
    }
  }

  async function open() {
    if (!users.token || visible.value) return
    visible.value = true
    await refresh()
  }

  async function confirm() {
    const token = preview.value?.confirmation_token
    if (!visible.value || checking.value || submitting.value || token == null) return
    const sessionVersion = users.sessionVersion
    if (!isCurrentSession(sessionVersion)) return
    submitting.value = true
    message.value = ''
    try {
      const result = await deleteUser(token)
      if (!isCurrentSession(sessionVersion)) return
      if (result.kind === 'conflict') {
        clearVerification()
        preview.value = result.preview
        message.value = result.preview.blockers.length > 0
          ? '未完成工作有变化，请处理后刷新状态。'
          : '注销范围已重新核对，请查看最新内容并再次确认。'
        return
      }
      ElMessage.success('注销成功')
      await redirectToLogin(sessionVersion)
    } catch (error) {
      if (!isAxiosError(error)) throw error
      if (!isCurrentSession(sessionVersion)) return
      const failure = getRequestError(error, '注销失败，请刷新状态后重试。')
      if (failure.notified || failure.kind === 'cancelled') return
      preview.value = null
      if (isWriteOutcomeUnconfirmed(failure)) {
        const reason = failure.kind === 'server' ? `${failure.message}。` : ''
        ElMessage.warning(failure.publicReason ?? `${reason}暂时无法确认账号是否已注销，正在检查登录状态。请先不要重复注销。`)
        visible.value = false
        await verifySession(sessionVersion)
      } else {
        if (failure.status === 403 || failure.status === 409) clearVerification()
        message.value = failure.message
      }
    } finally {
      if (users.sessionVersion === sessionVersion) submitting.value = false
    }
  }

  return { visible, checking, submitting, preview, message, open, close, refresh, confirm }
}
