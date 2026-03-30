const statisticRouter = {
    path:'/statistic',
    name:'Statistic',
    meta: {
        title: '检测结果分析'
    },
    component:()=>import('@/views/statistic/index.vue'),
}
export default statisticRouter