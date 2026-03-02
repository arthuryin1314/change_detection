const loginRouter = {
    path:'/login',
    component:()=>import('@/views/login/index.vue'),
    name:'Login',
}
export default loginRouter