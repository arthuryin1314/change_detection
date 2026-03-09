import databaseRouter from './database'
import changeDetectionRouter from './changeDetection'
import statisticRouter from './statistic'
import settingsRouter from './settings'
const layoutRouter = {
    path:'/',
    component:()=>import('@/views/layout/index.vue'),
    name:'Layout',
    redirect: '/database',
    children:[
        databaseRouter,
        changeDetectionRouter,
        statisticRouter,
        settingsRouter,
    ]
}
export default layoutRouter