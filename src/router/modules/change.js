const changeRouter = {
    path:'/change',
    name:'Change',
    meta: {
        title: '变化检测'
    },
    component:()=>import('@/views/change/index.vue'),
}
export default changeRouter