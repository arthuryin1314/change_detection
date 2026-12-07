import databaseRouter from './database'
import changeDetectionRouter from './changeDetection'
import statisticRouter from './statistic'
import modelDatabaseRouter from './modelDatabase'
import userManagementRouter from './userManagement'
import type { RouteRecordRaw } from 'vue-router'

const layoutRouter = {
  path:'/',
  component:()=>import('@/views/layout/index.vue'),
  name:'Layout',
  redirect: '/database',
  children:[
    databaseRouter,
    changeDetectionRouter,
    statisticRouter,
    modelDatabaseRouter,
    userManagementRouter,
  ]
} satisfies RouteRecordRaw

export default layoutRouter
