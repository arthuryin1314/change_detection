const identifyRouter = {
  path:'identification',
  name:'Identification',
  meta: {
    title: '地物识别',
    keepAlive: true,
    componentName: 'IdentificationIndexView',
  },
  component:()=>import('@/views/identification/index.vue'),
}
export default identifyRouter