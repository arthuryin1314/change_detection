import type { RouteRecordRaw } from 'vue-router'

const statisticRouter = {
  path:'/statistic',
  name:'Statistic',
  meta: {
    title: '检测结果分析'
  },
  component:()=>import('@/views/statistics/index.vue'),
} satisfies RouteRecordRaw

export default statisticRouter
