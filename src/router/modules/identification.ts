import type { RouteRecordRaw } from 'vue-router'

const identifyRouter = {
  path:'identification',
  name:'Identification',
  meta: {
    title: '地物识别',
    keepAlive: true,
    componentName: 'IdentificationIndexView',
  },
  component:()=>import('@/views/identification/detection/index.vue'),
} satisfies RouteRecordRaw

export default identifyRouter
