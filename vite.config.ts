import { fileURLToPath, URL } from 'node:url'
import { Agent } from 'node:http'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'
import { IMAGE_CHUNK_TIMEOUT_MS, IMAGE_SAVE_TIMEOUT_MS } from './src/api/image/uploadTimeout'
import { EXPORT_DOWNLOAD_TIMEOUT_MS } from './src/api/result/exportDownloadTimeout'
import { ACCOUNT_DELETION_TIMEOUT_MS } from './src/api/user/accountDeletionTimeout'

const backendAgent = new Agent({ keepAlive: true })
const identificationAgent = new Agent({ keepAlive: false })
const accountDeletionProxyTimeout = ACCOUNT_DELETION_TIMEOUT_MS + 5_000

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    vueDevTools(),
    // main.ts 全局载入 Element Plus 样式，各路由只自动导入组件和指令。
    AutoImport({
      resolvers: [ElementPlusResolver({ importStyle: false })],
    }),
    Components({
      resolvers: [ElementPlusResolver({ importStyle: false })],
    }),
  ],
  optimizeDeps: {
    // 预处理路由自动导入的组件入口，避免首次切换触发整页重载。
    include: ['element-plus/es'],
  },
  server: {
    proxy: {
      // 大模型包上传使用十分钟预算，与上传客户端一致。
      '/api/models/upload': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        timeout: 600000,
        proxyTimeout: 600000,
        agent: backendAgent,
      },
      '/api/segment': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        timeout: 600000,
        proxyTimeout: 600000,
        agent: backendAgent,
      },
      // 成品校验与原生下载需要大文件传输的超时预算。
      '^/api/(?:(?:identification-results/[0-9a-f]{32}|change-results/history/\\d+|binary-change-tasks/[0-9a-f]{32}/result)/vector|exports/(?:\\d+/download(?:/file/[A-Za-z0-9_-]+)?|change-zip(?:/\\d+/download(?:/file/[A-Za-z0-9_-]+)?)?))(?:\\?|$)': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        timeout: EXPORT_DOWNLOAD_TIMEOUT_MS,
        proxyTimeout: EXPORT_DOWNLOAD_TIMEOUT_MS,
        agent: backendAgent,
      },
      // 识别状态请求短且频繁，关闭连接复用以避免复用已被后端关闭的套接字。
      '/api/identification-results': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        timeout: 30000,
        proxyTimeout: 30000,
        agent: identificationAgent,
      },
      // PDF 同步生成可能超过 30 秒，与前端报告请求的 120 秒等待预算一致。
      '^/api/(?:change-results/history/\\d+|binary-change-tasks/[0-9a-f]{32}/result)/report\\.pdf(?:\\?|$)': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        timeout: 120000,
        proxyTimeout: 120000,
        agent: backendAgent,
      },
      // 保留客户端先报告注销超时并核实登录状态的机会。
      '^/api/users/deleteUser(?:\\?|$)': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        timeout: accountDeletionProxyTimeout,
        proxyTimeout: accountDeletionProxyTimeout,
        agent: backendAgent,
      },
      // 把 /api 开头的请求转发到后端
      '/api': {
        target: 'http://127.0.0.1:8000', // 你的 FastAPI 地址
        changeOrigin: true,
        timeout: 30000,
        proxyTimeout: 30000,
        agent: backendAgent,
        configure(proxy) {
          proxy.on('proxyReq', (outgoing, incoming) => {
            if (!incoming.headers['x-heavy-task-id'] || incoming.url === undefined) return
            const [path] = incoming.url.split('?', 1)
            const saving = (incoming.method === 'POST' && path === '/api/images') ||
              (incoming.method === 'PUT' && /^\/api\/images\/\d+$/u.test(path))
            const uploading = incoming.method === 'PUT' && /^\/api\/images\/uploads\/[^/]+\/chunks\/\d+$/u.test(path)
            const timeout = saving ? IMAGE_SAVE_TIMEOUT_MS : uploading ? IMAGE_CHUNK_TIMEOUT_MS : undefined
            if (timeout === undefined) return
            incoming.setTimeout(timeout)
            // The proxy applies its default outgoing timeout as the socket is assigned.
            queueMicrotask(() => outgoing.setTimeout(timeout))
          })
        },
        // rewrite: (path) => path.replace(/^\/api/, ''), // 不需要，因为你的接口就是 /api 开头
      },
    }
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    },
  },
})
