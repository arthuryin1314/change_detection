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
type StoredSession = { token: string | null; userInfo: StoredUser | null }
const SESSION_KEY = 'users'

function deserializeSession(raw: string): StoredSession {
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

function readSession(storage: Storage | undefined): StoredSession | null {
  try {
    const current = storage?.getItem(SESSION_KEY)
    return current == null ? null : deserializeSession(current)
  } catch {
    return null
  }
}

export const useUsersStore = defineStore('users', () => {
  const mapViews = useMapViewStore()
  const modelCatalog = useModelCatalogStore()
  const imageCatalog = useImageCatalogStore()
  let storage: Storage | undefined
  try {
    storage = globalThis.localStorage
  } catch {
    // A tab can still authenticate when browser storage is unavailable.
  }
  const initial = readSession(storage)
  let sessionPersisted = initial?.token != null
  const token = ref(initial?.token ?? null)
  const userInfo = ref(initial?.userInfo ?? null)
  const sessionVersion = ref(0)
  const profileLoaded = ref(false)
  const profileLoading = ref(false)
  let profileRequest: Promise<void> | undefined

  function persistSession(previousToken?: string): void {
    if (storage === undefined) return
    // Background work in an older tab must not replace a login saved by another tab.
    if (previousToken !== undefined && readSession(storage)?.token !== previousToken) return
    try {
      storage.setItem(SESSION_KEY, JSON.stringify({ token: token.value, userInfo: userInfo.value }))
      sessionPersisted = token.value !== null
    } catch {
      // Keep the current tab usable if the browser disallows persistence.
    }
  }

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
    sessionPersisted = false
    token.value = auth.token
    userInfo.value = auth.userInfo
    profileLoaded.value = true
    persistSession()
    return true
  }

  function endSession(expectedVersion: number): boolean {
    if (expectedVersion !== sessionVersion.value || !token.value) return false
    const previousToken = token.value
    resetSessionWork(true)
    token.value = null
    userInfo.value = null
    persistSession(previousToken)
    return true
  }

  function loadProfile(): Promise<void> {
    if (profileRequest) return profileRequest
    const version = sessionVersion.value
    const previousUser = userInfo.value
    profileLoading.value = true
    profileRequest = getUserInfo().then(user => {
      if (sessionVersion.value !== version) return
      if (userInfo.value === previousUser) {
        userInfo.value = user
        if (token.value !== null) persistSession(token.value)
      }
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
    persistSession(token.value)
    return true
  }

  function isPersistedSessionCurrent(): boolean {
    return token.value !== null && readSession(storage)?.token === token.value
  }

  function isBrowserSessionCurrent(): boolean {
    return token.value !== null && (!sessionPersisted || isPersistedSessionCurrent())
  }

  function endExternallyChangedSession(event: StorageEvent): boolean {
    return event.storageArea === storage && (event.key === SESSION_KEY || event.key === null)
      && !isBrowserSessionCurrent() && endSession(sessionVersion.value)
  }

  return {
    token, userInfo, sessionVersion, profileLoaded, profileLoading, startSession, endSession, loadProfile, updateProfile,
    isPersistedSessionCurrent, isBrowserSessionCurrent, endExternallyChangedSession,
  }
})
