import type { RouteRecordRaw } from 'vue-router'

export default [
  {
    path: 'identification',
    name: 'Identification',
    meta: {
      title: '地物识别',
      menu: { order: 20 },
      keepAlive: true,
      componentName: 'IdentificationIndexView',
    },
    component: () => import('@/views/identification/detection/index.vue'),
  },
  {
    path: 'identification-history',
    name: 'IdentificationHistory',
    meta: { title: '地物识别历史' },
    component: () => import('@/views/identification/history/index.vue'),
  },
] satisfies RouteRecordRaw[]
