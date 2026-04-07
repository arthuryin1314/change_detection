const databaseRouter = {
  path:'/database',
  name:'Database',
  meta: {
    title: '数据管理',
    keepAlive: true
  },
  component:()=>import('@/views/database/index.vue')
}
export default databaseRouter