import type { RouteRecordRaw } from 'vue-router'
import { View } from '@element-plus/icons-vue'
import compareRoute from './compare'
import identificationRoutes from './identification'
import changeRoutes from './change'

const analysisRoute = {
  path: '/changeDetection',
  name: 'ChangeDetection',
  meta: {
    title: '遥感影像分析模块',
    menu: { icon: View, order: 30 },
    keepAlive: true,
    componentName: 'ChangeDetectionPage',
  },
  redirect: { name: compareRoute.name },
  component: () => import('@/views/change/index.vue'),
  children: [compareRoute, ...identificationRoutes, ...changeRoutes],
} satisfies RouteRecordRaw

export default analysisRoute
