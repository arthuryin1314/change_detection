import type { RouteRecordRaw } from 'vue-router'
import { View } from '@element-plus/icons-vue'

const modelRoute = {
  path: '/modelDatabase',
  name: 'modelDatabase',
  meta: {
    title: '模型仓库',
    menu: { icon: View, order: 20 },
    keepAlive: true,
    componentName: 'ModelDatabasePage',
  },
  component: () => import('@/views/model/index.vue'),
} satisfies RouteRecordRaw

export default modelRoute
