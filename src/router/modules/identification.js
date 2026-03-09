const identifyRouter = {
    path:'/identification',
    name:'Identification',
    meta: {
        title: '地物识别'
    },
    component:()=>import('@/views/identification/index.vue'),
}
export default identifyRouter