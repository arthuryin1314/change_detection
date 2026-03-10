import request from '@/utils/request'

export function upLoadImage(data) {
    return request({
        url:'/images/upload',
        method:'post',
        data
    })
}

export function initImageChunkUpload(data) {
    return request({
        url: '/images/upload/init',
        method: 'post',
        data
    })
}

export function getImageChunkUploadStatus(params) {
    return request({
        url: '/images/upload/status',
        method: 'get',
        params
    })
}

export function uploadImageChunk(data) {
    return request({
        url: '/images/upload/chunk',
        method: 'post',
        data,
        headers: {
            'Content-Type': 'multipart/form-data'
        }
    })
}

export function completeImageChunkUpload(data) {
    return request({
        url: '/images/upload/complete',
        method: 'post',
        data
    })
}

export function getImageList() {
    return request({
        url:'/images/list',
        method:'get'
    })
}