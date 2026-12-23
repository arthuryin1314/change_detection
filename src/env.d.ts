/// <reference types="vite/client" />

import 'axios'
import type { ResponseFileFormat } from '@/utils/file/responseFile'
import type { RequestErrorSource } from '@/utils/http/apiError'

declare module 'axios' {
  // Must match AxiosRequestConfig's upstream generic declaration exactly.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars, @typescript-eslint/no-explicit-any
  interface AxiosRequestConfig<D = any> {
    silentError?: boolean
    anonymous?: boolean
    sessionVersion?: number
    errorSource?: RequestErrorSource
    readOnly?: boolean
    fileFormat?: ResponseFileFormat
  }
}
