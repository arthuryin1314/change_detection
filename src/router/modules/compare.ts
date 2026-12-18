import type { RouteRecordRaw } from 'vue-router'

const compareRoute = {
  path: 'compare',
  name: 'Compare',
  meta: {
    title: '影像比对',
    menu: { order: 10 },
    keepAlive: true,
    componentName: 'CompareIndexView',
  },
  component: () => import('@/views/compare/index.vue'),
} satisfies RouteRecordRaw

export default compareRoute
