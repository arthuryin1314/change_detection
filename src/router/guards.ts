import { computed, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { useRoute, useRouter } from 'vue-router'
import type { RouteLocationNormalized, Router } from 'vue-router'
import { useUsersStore } from '@/stores/users'

function requiresAdmin(route: RouteLocationNormalized): boolean {
  return route.matched.some(record => record.meta.requiresAdmin)
}

function hasAdminAccess(users: ReturnType<typeof useUsersStore>): boolean {
  return users.profileLoaded && users.userInfo?.is_admin === true
}

export function registerNavigationGuards(router: Router) {
  router.beforeEach(async to => {
    const users = useUsersStore()
    if (!users.token && !to.meta.public) return '/login'
    if (!requiresAdmin(to)) return

    const sessionVersion = users.sessionVersion
    try {
      await users.loadProfile()
    } catch {
      // 请求层负责错误提示和失效会话处理。
      if (users.sessionVersion !== sessionVersion) return false
      return users.token ? '/database' : '/login'
    }
    if (users.sessionVersion !== sessionVersion) return false
    if (hasAdminAccess(users)) return
    const title = to.matched.at(-1)?.meta.title ?? '该页面'
    ElMessage.warning(`仅管理员可访问“${title}”，当前账号无此权限。`)
    return '/database'
  })
}

export function useCurrentRouteAccess() {
  const users = useUsersStore()
  const route = useRoute()
  const router = useRouter()
  const canAccessAdmin = computed(() => hasAdminAccess(users))
  const canRenderRoute = computed(() => !requiresAdmin(route) || canAccessAdmin.value)

  watch(() => users.profileLoaded && !canRenderRoute.value, accessDenied => {
    if (accessDenied) void router.replace('/database')
  }, { immediate: true })

  return { canAccessAdmin, canRenderRoute }
}
