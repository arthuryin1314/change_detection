const modelDatabaseRouter = {
  path:'/modelDatabase',
  name:'modelDatabase',
  meta: {
    title: '模型仓库',
    keepAlive: true,
    componentName: 'modelDatabasePage',
  },
  component:()=>import('@/views/modelDatabase/index.vue')
}
export default modelDatabaseRouter