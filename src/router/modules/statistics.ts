import type { RouteRecordRaw } from 'vue-router'

const statisticsRoute = {
  path: '/statistic',
  name: 'Statistic',
  meta: {
    title: '检测结果分析',
  },
  component: () => import('@/views/statistics/index.vue'),
} satisfies RouteRecordRaw

export default statisticsRoute
