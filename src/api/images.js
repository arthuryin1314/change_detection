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
        data,
        silentError: true
    })
}

export function getImageChunkUploadStatus(params) {
    return request({
        url: '/images/upload/status',
        method: 'get',
        params,
        silentError: true
    })
}

export function uploadImageChunk(data) {
    return request({
        url: '/images/upload/chunk',
        method: 'post',
        data,
        silentError: true,
        headers: {
            'Content-Type': 'multipart/form-data'
        }
    })
}

export function completeImageChunkUpload(data) {
    return request({
        url: '/images/upload/complete',
        method: 'post',
        data,
        silentError: true
    })
}

export function getImageList(params) {
    return request({
        url:'/images/list',
        method:'get',
        params
    })
}

export function getImageDetails(imageId) {
    return request({
        url:`/images/${imageId}`,
        method:'get'
    })
}

export function updateImage(imageId, data) {
    return request({
        url:`/images/update/${imageId}`,
        method:'put',
        data,
        headers: {
            'Content-Type': 'multipart/form-data'
        }
    })
}

export function deleteImage(imageId) {
    return request({
        url:`/images/delete/${imageId}`,
        method:'delete'
    })
}

export function getImageByName(imageName, params = {}) {
    return request({
        url:`/images/search`,
        method:'get',
        params:{
            q:imageName,
            ...params
        }
    })
}