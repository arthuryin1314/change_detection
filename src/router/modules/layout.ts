import type { RouteRecordRaw } from 'vue-router'
import imageRoute from './image'
import analysisRoute from './analysis'
import statisticsRoute from './statistics'
import modelRoute from './model'
import userManagementRoute from './userManagement'

const layoutRoute = {
  path: '/',
  component: () => import('@/views/layout/index.vue'),
  name: 'Layout',
  redirect: '/database',
  children: [imageRoute, analysisRoute, statisticsRoute, modelRoute, userManagementRoute],
} satisfies RouteRecordRaw

export default layoutRoute
