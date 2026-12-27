import type { RouteRecordRaw } from 'vue-router'
import LayoutPage from '@/views/layout/index.vue'
import imageRoute from './image'
import analysisRoute from './analysis'
import statisticsRoute from './statistics'
import modelRoute from './model'
import userManagementRoute from './userManagement'

const layoutRoute = {
  path: '/',
  component: LayoutPage,
  name: 'Layout',
  redirect: '/database',
  children: [imageRoute, analysisRoute, statisticsRoute, modelRoute, userManagementRoute, {
    path: 'tasks',
    name: 'TaskCenter',
    component: () => import('@/views/task/index.vue'),
    meta: { title: '消息与任务中心' },
  }],
} satisfies RouteRecordRaw

export default layoutRoute
