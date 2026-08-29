import type { RouteRecordRaw } from 'vue-router'

const changeRouter = {
  path:'change',
  name:'Change',
  meta: {
    title: '变化检测'
  },
  component:()=>import('@/views/change/index.vue'),
} satisfies RouteRecordRaw

export default changeRouter
