import type { RouteRecordRaw } from 'vue-router'
import { UserFilled } from '@element-plus/icons-vue'

const userManagementRoute = {
  path: '/userManagement',
  name: 'userManagement',
  meta: { title: '用户管理', requiresAdmin: true, menu: { icon: UserFilled, order: 50 } },
  component: () => import('@/views/userManagement/index.vue'),
} satisfies RouteRecordRaw

export default userManagementRoute
