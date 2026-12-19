import axios, { AxiosError, CanceledError, isCancel } from 'axios'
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

export async function redirectToLogin(sessionVersion: number): Promise<void> {
  if (useUsersStore().endSession(sessionVersion)) await router.replace('/login')
}

function isStaleRequest(config: AxiosRequestConfig | undefined): boolean {
  return config?.sessionVersion !== undefined && config.sessionVersion !== useUsersStore().sessionVersion
}

// 添加请求拦截器
axiosInstance.interceptors.request.use(function (config) {
  // 在发送请求之前做些什么
  if (config.anonymous) return config
  const users = useUsersStore()
  const token = users.token
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
    config.sessionVersion = users.sessionVersion
  }
  return config
}, undefined, { synchronous: true })

// 添加响应拦截器
axiosInstance.interceptors.response.use(function (response) {
  if (isStaleRequest(response.config)) throw new CanceledError()
  // 2xx 范围内的状态码都会触发该函数。
  if (response.config.responseType === 'blob') return response.data
  if (response.data == null) throw new AxiosError('接口响应缺少响应体', AxiosError.ERR_BAD_RESPONSE)
  return (response.data as ApiResponse<unknown>).data as typeof response
}, function (error: AxiosError) {
  if (isStaleRequest(error.config)) throw new CanceledError()
  if (isCancel(error)) return Promise.reject(error)
  // 超出 2xx 范围的状态码都会触发该函数。
  // 对响应错误做点什么
  const status = error.response?.status
  const message = getApiErrorMessage(error, '请求失败')
  const isBlobRequest = error.config?.responseType === 'blob'

  if (!error.config?.anonymous && (status === 401 || (
    !isBlobRequest && /token.*过期|过期.*token|登录过期|未登录|unauthorized/i.test(message)
  ))) {
    const usersStore = useUsersStore()
    const sessionVersion = error.config?.sessionVersion
    if (usersStore.token && sessionVersion === usersStore.sessionVersion) {
      ElMessage.error('登录已过期，请重新登录')
      void redirectToLogin(sessionVersion)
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
