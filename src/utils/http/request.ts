import axios, { AxiosError, CanceledError, isCancel } from 'axios'
import type { AxiosRequestConfig, AxiosResponse } from 'axios'
import { ElMessage } from 'element-plus'
import { useUsersStore } from '@/stores/users'
import router from '@/router'
import { getRequestError, markRequestErrorNotified, parseRequestErrorBody } from '@/utils/http/apiError'
import { validateResponseFile } from '@/utils/file/responseFile'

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

function assertCurrentRequest(config: AxiosRequestConfig | undefined): void {
  if (config?.signal?.aborted || isStaleRequest(config)) throw new CanceledError()
}

async function readFileResponse(response: AxiosResponse<unknown>): Promise<Blob> {
  const { data, config } = response
  const isFile = data instanceof Blob && data.size > 0
  if (isFile) {
    const file = config.fileFormat === undefined ? data : await validateResponseFile(data, config.fileFormat)
    assertCurrentRequest(config)
    if (file !== null) return file
  }
  const fileFailure = {
    map: '地图暂时显示不出来',
    'report-preview': '报告暂时打不开',
    'image-preview': '这张原图暂时打不开',
    download: '这次没有下载成功，请稍后重新下载',
    upload: '暂时无法读取上传结果',
    request: '收到的文件无法打开，请稍后再试',
  }
  const message = fileFailure[config.errorSource ?? 'request']
  throw new AxiosError(message, AxiosError.ERR_BAD_RESPONSE, config, undefined, response)
}

// 添加请求拦截器
axiosInstance.interceptors.request.use(function (config) {
  // 在发送请求之前做些什么
  if (config.anonymous) return config
  const users = useUsersStore()
  const token = users.token
  config.sessionVersion = users.sessionVersion
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
}, undefined, { synchronous: true })

// 添加响应拦截器
axiosInstance.interceptors.response.use(function (response) {
  assertCurrentRequest(response.config)
  // 2xx 范围内的状态码都会触发该函数。
  if (response.config.responseType === 'blob') return readFileResponse(response) as unknown as typeof response
  const payload: unknown = response.data
  if (typeof payload !== 'object' || payload === null || !('data' in payload) ||
      ('code' in payload && typeof payload.code === 'number' && payload.code >= 400)) {
    throw new AxiosError('暂时无法读取结果，请稍后再试', AxiosError.ERR_BAD_RESPONSE, response.config, undefined, response)
  }
  return payload.data as typeof response
})

axiosInstance.interceptors.response.use(undefined, async function (error: AxiosError) {
  assertCurrentRequest(error.config)
  if (isCancel(error)) throw error
  // 超出 2xx 范围的状态码都会触发该函数。
  // 对响应错误做点什么
  const status = error.response?.status
  const parsing = status === 401 ? undefined : parseRequestErrorBody(error)
  if (parsing !== undefined) {
    await parsing
    assertCurrentRequest(error.config)
  }
  const failure = getRequestError(error)
  if (failure.kind === 'cancelled') throw error

  if (!error.config?.anonymous && (status === 401 || failure.kind === 'session-expired')) {
    const usersStore = useUsersStore()
    const sessionVersion = error.config?.sessionVersion
    if (usersStore.token && sessionVersion === usersStore.sessionVersion) {
      ElMessage.error('登录已过期，请重新登录')
      markRequestErrorNotified(error)
      void redirectToLogin(sessionVersion)
    }
    throw error
  }

  const isSilentError = Boolean(error.config?.silentError)
  if (!isSilentError) {
    ElMessage.error(failure.message)
    markRequestErrorNotified(error)
  }
  throw error
})

export default axiosInstance as unknown as RequestClient
