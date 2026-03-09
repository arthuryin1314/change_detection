const settingsRouter = {
    path:'/settings',
    name:'Settings',
    meta: {
        title: '系统设置'
    },
    component:()=>import('@/views/settings/index.vue'),
}
export default settingsRouter