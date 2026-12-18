import { ElMessage } from 'element-plus'
import type { RouteRecordRaw } from 'vue-router'
import { getUserInfo } from '@/api/user/accounts'
import { useUsersStore } from '@/stores/users'

const userManagementRouter = {
  path: '/userManagement',
  name: 'userManagement',
  meta: { title: '用户管理' },
  component: () => import('@/views/userManagement/index.vue'),
  async beforeEnter() {
    const users = useUsersStore()
    const token = users.token
    const previousUser = users.userInfo
    try {
      const user = await getUserInfo()
      if (users.token !== token) return false
      if (users.userInfo === previousUser) users.userInfo = user
      if (user.is_admin) return true
      ElMessage.warning('仅管理员可访问用户管理')
    } catch {
      // 请求层负责错误提示和失效会话处理。
    }
    return users.token ? '/database' : '/login'
  },
} satisfies RouteRecordRaw

export default userManagementRouter
