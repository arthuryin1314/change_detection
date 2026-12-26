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
  children: [imageRoute, analysisRoute, statisticsRoute, modelRoute, userManagementRoute],
} satisfies RouteRecordRaw

export default layoutRoute
