const compareRouter = {
  path:'compare',
  name:'Compare',
  meta: {
    title: '影像比对',
    keepAlive: true,
    componentName: 'CompareIndexView',
  },
  component:()=>import('@/views/compare/index.vue'),
}
export default compareRouter