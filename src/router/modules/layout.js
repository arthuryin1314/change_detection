import databaseRouter from './database'
import changeDetectionRouter from './changeDetection'
import statisticRouter from './statistic'

const layoutRouter = {
    path:'/',
    component:()=>import('@/views/layout/index.vue'),
    name:'Layout',
    redirect: '/database',
    children:[
        databaseRouter,
        changeDetectionRouter,
        statisticRouter,
    ]
}
export default layoutRouter