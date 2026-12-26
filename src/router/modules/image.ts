import type { RouteRecordRaw } from 'vue-router'
import { DataAnalysis } from '@element-plus/icons-vue'
import DatabasePage from '@/views/image/index.vue'

const imageRoute = {
  path: '/database',
  name: 'Database',
  meta: {
    title: '数据管理',
    menu: { name: '遥感影像数据管理', icon: DataAnalysis, order: 10 },
    keepAlive: true,
    componentName: 'DatabasePage',
  },
  component: DatabasePage,
} satisfies RouteRecordRaw

export default imageRoute
