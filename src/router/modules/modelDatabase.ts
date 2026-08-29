import type { RouteRecordRaw } from 'vue-router'

const modelDatabaseRouter = {
  path:'/modelDatabase',
  name:'modelDatabase',
  meta: {
    title: '模型仓库',
    keepAlive: true,
    componentName: 'modelDatabasePage',
  },
  component:()=>import('@/views/modelDatabase/index.vue')
} satisfies RouteRecordRaw

export default modelDatabaseRouter
