import type { RouteRecordRaw } from 'vue-router'
import type { MenuGroup } from '../meta'

const changeModesMenu = {
  index: '/changeDetection/change-modes',
  title: '变化检测',
  order: 30,
} satisfies MenuGroup

export default [
  {
    path: 'change',
    name: 'Change',
    meta: { title: '地物分类对比', menu: { group: changeModesMenu, order: 10 } },
    component: () => import('@/views/change/classification/index.vue'),
  },
  {
    path: 'binary-change',
    name: 'BinaryChange',
    meta: { title: '二值变化检测', menu: { group: changeModesMenu, order: 20 } },
    component: () => import('@/views/change/binary/index.vue'),
  },
  {
    path: 'change-history',
    name: 'ChangeHistory',
    meta: { title: '变化检测历史' },
    component: () => import('@/views/change/history/index.vue'),
  },
] satisfies RouteRecordRaw[]
