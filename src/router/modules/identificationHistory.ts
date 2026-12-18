import type { RouteRecordRaw } from 'vue-router'

const identificationHistoryRouter = {
  path: 'identification-history',
  name: 'IdentificationHistory',
  meta: {
    title: '地物识别历史',
  },
  component: () => import('@/views/identification/history/index.vue'),
} satisfies RouteRecordRaw

export default identificationHistoryRouter
