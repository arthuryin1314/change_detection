import request from "@/utils/request";

export function register(user) {
    return request({
        url:'/users/register',
        method:'post',
        data:user
    })
}

export function login(user) {
    return request({
        url:'/users/login',
        method:'post',
        data:user
    })
}

export function getUserInfo() {
    return request({
        url:'/users/info',
        method:'get'
    })
}

export function updateUserInfo(data) {
    return request({
        url:'/users/updateInfo',
        method:'put',
        data
    })
}

export function updatePassword(data) {
    return request({
        url:'/users/updatePassword',
        method:'put',
        data
    })
}

export function logout() {
    return request({
        url:'/users/logout',
        method:'post'
    })
}

export function deleteUser() {
    return request({
        url:'/users/deleteUser',
        method:'delete'
    })
}