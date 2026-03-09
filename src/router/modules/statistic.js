const statisticRouter = {
    path:'/statistic',
    name:'Statistic',
    meta: {
        title: '统计分析'
    },
    component:()=>import('@/views/statistic/index.vue'),
}
export default statisticRouter