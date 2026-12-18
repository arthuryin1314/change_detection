/// <reference types="vite/client" />

import 'axios'
import 'vue-router'

declare module 'axios' {
  // Must match AxiosRequestConfig's upstream generic declaration exactly.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars, @typescript-eslint/no-explicit-any
  interface AxiosRequestConfig<D = any> {
    silentError?: boolean
    anonymous?: boolean
    sessionVersion?: number
  }
}

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    keepAlive?: boolean
    componentName?: string
  }
}
