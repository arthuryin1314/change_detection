import type { RouteRecordRaw } from 'vue-router'

const databaseRouter = {
  path:'/database',
  name:'Database',
  meta: {
    title: '数据管理',
    keepAlive: true,
    componentName: 'DatabasePage',
  },
  component:()=>import('@/views/database/index.vue')
} satisfies RouteRecordRaw

export default databaseRouter
