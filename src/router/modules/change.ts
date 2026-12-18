import type { RouteRecordRaw } from 'vue-router'

const changeRouter = {
  path:'change',
  name:'Change',
  meta: {
    title: '地物分类对比'
  },
  component:()=>import('@/views/change/classification/index.vue'),
} satisfies RouteRecordRaw

export default changeRouter
