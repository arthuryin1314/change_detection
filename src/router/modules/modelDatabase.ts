import type { RouteRecordRaw } from 'vue-router'

const modelDatabaseRouter = {
  path:'/modelDatabase',
  name:'modelDatabase',
  meta: {
    title: '模型仓库',
    keepAlive: true,
    componentName: 'ModelDatabasePage',
  },
  component:()=>import('@/views/model/index.vue')
} satisfies RouteRecordRaw

export default modelDatabaseRouter
