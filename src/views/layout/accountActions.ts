import { computed, shallowRef, watch } from 'vue'
import { AxiosError, isAxiosError } from 'axios'
import { ElMessage, ElMessageBox } from 'element-plus'
import { logout } from '@/api/auth/authentication'
import { deleteUser, verifyCurrentSession } from '@/api/user/accounts'
import { useUsersStore } from '@/stores/users'
import { getApiErrorResponseMessage } from '@/utils/http/apiError'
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

  async function confirmEndSession(deleting: boolean, sessionVersion: number) {
    try {
      await ElMessageBox.confirm(
        deleting ? '确认注销账号？此操作不可恢复。' : '确定退出登录？',
        deleting ? '注销账号' : '退出登录',
        {
          confirmButtonText: deleting ? '确认注销' : '确认退出登录',
          cancelButtonText: '取消',
          type: 'warning',
        },
      )
    } catch (action) {
      if (action !== 'cancel' && action !== 'close') throw action
      if (users.sessionVersion === sessionVersion) ElMessage.info(deleting ? '已取消注销' : '已取消退出登录')
      return false
    }
    return true
  }

  async function endAccountSession(command: 'logout' | 'deleteUser') {
    if (!users.token || actionPending.value) return
    const sessionVersion = users.sessionVersion
    const deleting = command === 'deleteUser'
    endingSession.value = true

    try {
      if (!await confirmEndSession(deleting, sessionVersion) ||
          users.sessionVersion !== sessionVersion) return
      try {
        await (deleting ? deleteUser() : logout())
      } catch (error) {
        if (!isAxiosError(error)) throw error
        if (users.sessionVersion !== sessionVersion) return
        const status = error.response?.status
        const timedOut = error.code === AxiosError.ECONNABORTED ||
          error.code === AxiosError.ETIMEDOUT ||
          status === 504
        if (deleting && timedOut) {
          ElMessage.warning('注销结果未确认')
          await verifySession(sessionVersion)
        } else {
          if (deleting && (status === 403 || status === 409)) verification.value = undefined
          const action = deleting ? '注销' : '退出登录'
          const advice = error.code === AxiosError.ERR_NETWORK ? '请检查网络后重试' : '请稍后重试'
          const fallback = `${action}失败，${advice}`
          const message = !error.response && error.code === AxiosError.ERR_BAD_RESPONSE
            ? error.message
            : getApiErrorResponseMessage(error)
          ElMessage.error(message || fallback)
        }
        return
      }
      if (users.sessionVersion !== sessionVersion) return
      ElMessage.success(deleting ? '注销成功' : '已退出登录')
      await redirectToLogin(sessionVersion)
    } finally {
      if (users.sessionVersion === sessionVersion) endingSession.value = false
    }
  }

  return { actionPending, verification, retryVerification, endAccountSession }
}
