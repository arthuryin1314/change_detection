const compareRouter = {
  path:'compare',
  name:'Compare',
  meta: {
    title: '影像比对',
    keepAlive: true
  },
  component:()=>import('@/views/compare/index.vue'),
}
export default compareRouter