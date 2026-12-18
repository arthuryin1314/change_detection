import type { RouteRecordRaw } from 'vue-router'

const binaryChangeRouter = {
  path: 'binary-change',
  name: 'BinaryChange',
  meta: {
    title: '二值变化检测',
  },
  component: () => import('@/views/change/binary/index.vue'),
} satisfies RouteRecordRaw

export default binaryChangeRouter
