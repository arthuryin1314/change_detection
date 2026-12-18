import type { RouteRecordRaw } from 'vue-router'
import { PieChart } from '@element-plus/icons-vue'

const statisticsRoute = {
  path: '/statistic',
  name: 'Statistic',
  meta: {
    title: '检测结果分析',
    menu: { name: '变化检测结果统计分析', icon: PieChart, order: 40 },
  },
  component: () => import('@/views/statistics/index.vue'),
} satisfies RouteRecordRaw

export default statisticsRoute
