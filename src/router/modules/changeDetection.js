import compareRouter from './compare'
import identifyRouter from './identification'
import changeRouter from './change'
const changeDetectionRouter = {
  path:'/changeDetection',
  name:'ChangeDetection',
  meta: {
    title: '遥感影像分析模块',
    keepAlive: true,
    componentName: 'ChangeDetectionPage',
  },
  redirect:'compare',
  component:()=>import('@/views/changeDetection/index.vue'),
  children:[
    compareRouter,
    identifyRouter,
    changeRouter,
  ]
}
export default changeDetectionRouter