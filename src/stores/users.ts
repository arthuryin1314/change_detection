import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getUserInfo } from '@/api/user/accounts'
import { useMapViewStore } from '@/stores/mapView'
import { useModelCatalogStore } from '@/stores/modelCatalog'
import { useImageCatalogStore } from '@/stores/imageCatalog'
import { isUserIdentity } from '@/utils/auth/sessionResponse'
import type { AuthResult } from '@/types/auth/authentication'
import type { User } from '@/types/user/accounts'

// 旧版持久化会话由用户资料接口补齐身份和手机号验证状态。
type StoredUser = Pick<User, 'id' | 'username' | 'telNum'> & Partial<Pick<User, 'is_admin' | 'phone_verified'>>

function deserializeSession(raw: string): { token: string | null, userInfo: StoredUser | null } {
  const stored: unknown = JSON.parse(raw)
  if (!stored || typeof stored !== 'object' || !('token' in stored) || typeof stored.token !== 'string' || !stored.token) {
    return { token: null, userInfo: null }
  }

  const user = 'userInfo' in stored ? stored.userInfo : null
  if (!isUserIdentity(user)) return { token: stored.token, userInfo: null }
  const { id, username, telNum, is_admin, phone_verified } = user
  return {
    token: stored.token,
    userInfo: {
      id, username, telNum,
      ...(typeof is_admin === 'boolean' ? { is_admin } : {}),
      ...(typeof phone_verified === 'boolean' ? { phone_verified } : {}),
    },
  }
}

export const useUsersStore = defineStore('users', () => {
  const mapViews = useMapViewStore()
  const modelCatalog = useModelCatalogStore()
  const imageCatalog = useImageCatalogStore()
  const token = ref<string | null>(null)
  const userInfo = ref<StoredUser | null>(null)
  const sessionVersion = ref(0)
  const profileLoaded = ref(false)
  const profileLoading = ref(false)
  let profileRequest: Promise<void> | undefined

  function resetSessionWork(clearViews: boolean) {
    if (clearViews) mapViews.resetViews()
    modelCatalog.reset()
    imageCatalog.reset()
    profileRequest = undefined
    profileLoaded.value = false
    profileLoading.value = false
    sessionVersion.value++
  }

  function startSession(auth: AuthResult, expectedVersion: number): boolean {
    if (expectedVersion !== sessionVersion.value) return false
    resetSessionWork(userInfo.value?.id !== auth.userInfo.id)
    token.value = auth.token
    userInfo.value = auth.userInfo
    profileLoaded.value = true
    return true
  }

  function endSession(expectedVersion: number): boolean {
    if (expectedVersion !== sessionVersion.value || !token.value) return false
    resetSessionWork(true)
    token.value = null
    userInfo.value = null
    return true
  }

  function loadProfile(): Promise<void> {
    if (profileRequest) return profileRequest
    const version = sessionVersion.value
    const previousUser = userInfo.value
    profileLoading.value = true
    profileRequest = getUserInfo().then(user => {
      if (sessionVersion.value !== version) return
      if (userInfo.value === previousUser) userInfo.value = user
      profileLoaded.value = true
    }).finally(() => {
      if (sessionVersion.value !== version) return
      profileLoading.value = false
      profileRequest = undefined
    })
    return profileRequest
  }

  function updateProfile(user: User, expectedVersion: number): boolean {
    if (sessionVersion.value !== expectedVersion || !token.value) return false
    userInfo.value = user
    return true
  }

  return { token, userInfo, sessionVersion, profileLoaded, profileLoading, startSession, endSession, loadProfile, updateProfile }
},
{
  persist: {
    pick: ['token', 'userInfo'],
    serializer: { serialize: JSON.stringify, deserialize: deserializeSession },
  }
})
