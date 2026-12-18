import axios, { AxiosError } from 'axios'
import type { AxiosRequestConfig } from 'axios'
import { ElMessage } from 'element-plus'
import { useUsersStore } from '@/stores/users'
import router from '@/router'
import type { ApiResponse } from '@/types/common'
import { getApiErrorMessage } from '@/utils/http/apiError'

interface RequestClient {
  get<T>(url: string, config?: AxiosRequestConfig): Promise<T>
  post<T, D = unknown>(url: string, data?: D, config?: AxiosRequestConfig<D>): Promise<T>
  put<T, D = unknown>(url: string, data?: D, config?: AxiosRequestConfig<D>): Promise<T>
  delete<T>(url: string, config?: AxiosRequestConfig): Promise<T>
}

const axiosInstance = axios.create({
  baseURL: '/api',
  timeout: 60000,
  headers: { 'X-Custom-Header': 'foobar' }
})

let isRedirectingToLogin = false

export async function redirectToLogin(): Promise<void> {
  if (isRedirectingToLogin) {
    return
  }

  const usersStore = useUsersStore()
  usersStore.token = null
  usersStore.userInfo = null

  isRedirectingToLogin = true
  await router.replace('/login').finally(() => {
    isRedirectingToLogin = false
  })
}

// 添加请求拦截器
axiosInstance.interceptors.request.use(function (config) {
  // 在发送请求之前做些什么
  if (config.anonymous) return config
  const token = useUsersStore().token
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
}, function (error: unknown) {
  // 对请求错误做些什么
  return Promise.reject(error)
})

// 添加响应拦截器
axiosInstance.interceptors.response.use(function (response) {
  // 2xx 范围内的状态码都会触发该函数。
  if (response.config.responseType === 'blob') return response.data
  if (response.data == null) throw new AxiosError('接口响应缺少响应体', AxiosError.ERR_BAD_RESPONSE)
  return (response.data as ApiResponse<unknown>).data as typeof response
}, function (error: AxiosError) {
  // 超出 2xx 范围的状态码都会触发该函数。
  // 对响应错误做点什么
  const status = error.response?.status
  const message = getApiErrorMessage(error, '请求失败')

  if (!error.config?.anonymous && (status === 401 || /token.*过期|过期.*token|登录过期|未登录|unauthorized/i.test(message))) {
    const usersStore = useUsersStore()
    if (usersStore.token !== null && error.config?.headers.get('Authorization') === `Bearer ${usersStore.token}`) {
      ElMessage.error('登录已过期，请重新登录')
      redirectToLogin()
    }
    return Promise.reject(error)
  }

  const isSilentError = Boolean(error.config?.silentError)
  if (!isSilentError) {
    ElMessage.error(message)
  }
  return Promise.reject(error)
})

export default axiosInstance as unknown as RequestClient
