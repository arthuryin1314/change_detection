import { computed, shallowRef, watch } from 'vue'
import { isAxiosError } from 'axios'
import { ElMessage, ElMessageBox } from 'element-plus'
import { logout } from '@/api/auth/authentication'
import { verifyCurrentSession } from '@/api/user/accounts'
import { useUsersStore } from '@/stores/users'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import { redirectToLogin } from '@/utils/http/request'

type Verification = 'checking' | 'valid' | 'unavailable'

export function accountActions() {
  const users = useUsersStore()
  const verification = shallowRef<Verification>()
  const endingSession = shallowRef(false)
  const actionPending = computed(() => endingSession.value || verification.value === 'checking')

  watch(() => users.sessionVersion, () => {
    verification.value = undefined
    endingSession.value = false
  }, { flush: 'sync' })

  async function verifySession(sessionVersion: number) {
    verification.value = 'checking'
    try {
      await verifyCurrentSession()
      if (users.sessionVersion === sessionVersion) verification.value = 'valid'
    } catch (error) {
      if (!isAxiosError(error)) throw error
      // 401 由请求层清理会话，已切换的会话不接收旧请求的结果。
      if (users.sessionVersion === sessionVersion) verification.value = 'unavailable'
    }
  }

  async function retryVerification() {
    if (verification.value === 'unavailable' && !endingSession.value) {
      await verifySession(users.sessionVersion)
    }
  }

  async function confirmLogout(sessionVersion: number) {
    try {
      await ElMessageBox.confirm(
        '确定退出登录？服务器已受理的任务会继续处理。',
        '退出登录',
        {
          confirmButtonText: '确认退出登录',
          cancelButtonText: '取消',
          type: 'warning',
        },
      )
    } catch (action) {
      if (action !== 'cancel' && action !== 'close') throw action
      if (users.sessionVersion === sessionVersion) ElMessage.info('已取消退出登录')
      return false
    }
    return true
  }

  async function endAccountSession() {
    if (!users.token || actionPending.value) return
    const sessionVersion = users.sessionVersion
    endingSession.value = true

    try {
      if (!await confirmLogout(sessionVersion) ||
          users.sessionVersion !== sessionVersion) return
      try {
        await logout()
      } catch (error) {
        if (!isAxiosError(error)) throw error
        if (users.sessionVersion !== sessionVersion) return
        const failure = getRequestError(error)
        if (failure.notified || failure.kind === 'cancelled') return
        const unconfirmed = isWriteOutcomeUnconfirmed(failure)
        const reason = failure.kind === 'server' ? `${failure.message}。` : ''
        if (unconfirmed) {
          ElMessage.error(`${reason}暂时无法确认是否已退出。请刷新页面检查登录状态。`)
        } else {
          ElMessage.error(failure.publicReason ?? '退出登录失败，请稍后重试。')
        }
        return
      }
      if (users.sessionVersion !== sessionVersion) return
      ElMessage.success('已退出登录')
      await redirectToLogin(sessionVersion)
    } finally {
      if (users.sessionVersion === sessionVersion) endingSession.value = false
    }
  }

  function clearVerification() {
    verification.value = undefined
  }

  return { actionPending, verification, retryVerification, endAccountSession, verifySession, clearVerification }
}
