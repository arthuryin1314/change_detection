import type { RouteRecordRaw } from 'vue-router'

const changeHistoryRouter = {
  path: 'change-history',
  name: 'ChangeHistory',
  meta: {
    title: '变化检测历史',
  },
  component: () => import('@/views/changeHistory/index.vue'),
} satisfies RouteRecordRaw

export default changeHistoryRouter
