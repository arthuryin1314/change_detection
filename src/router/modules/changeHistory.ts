import type { RouteRecordRaw } from 'vue-router'

const changeHistoryRouter = {
  path: 'change-history',
  name: 'ChangeHistory',
  meta: {
    title: '变化检测历史',
  },
  component: () => import('@/views/change/history/index.vue'),
} satisfies RouteRecordRaw

export default changeHistoryRouter
