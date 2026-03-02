const signUpRouter = {
    path:'/signup',
    name:'SignUp',
    component:()=>import('@/views/signUp/index.vue')
}
export default signUpRouter