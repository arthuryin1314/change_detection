import { ElMessage } from 'element-plus'
import type { RouteRecordRaw } from 'vue-router'
import { useUsersStore } from '@/stores/users'

const userManagementRouter = {
  path: '/userManagement',
  name: 'userManagement',
  meta: { title: '用户管理' },
  component: () => import('@/views/userManagement/index.vue'),
  async beforeEnter() {
    const users = useUsersStore()
    const sessionVersion = users.sessionVersion
    try {
      await users.loadProfile()
    } catch {
      // 请求层负责错误提示和失效会话处理。
      if (users.sessionVersion !== sessionVersion) return false
      return users.token ? '/database' : '/login'
    }
    if (users.sessionVersion !== sessionVersion) return false
    if (users.userInfo?.is_admin) return true
    ElMessage.warning('仅管理员可访问用户管理')
    return '/database'
  },
} satisfies RouteRecordRaw

export default userManagementRouter
