import { fileURLToPath, URL } from 'node:url'
import { Agent } from 'node:http'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'
import { VECTOR_EXPORT_TIMEOUT_MS } from './src/api/result/vectorExportTimeout'
import { ACCOUNT_DELETION_TIMEOUT_MS } from './src/api/user/accountDeletionTimeout'

const backendAgent = new Agent({ keepAlive: true })
const identificationAgent = new Agent({ keepAlive: false })
const accountDeletionProxyTimeout = ACCOUNT_DELETION_TIMEOUT_MS + 5_000

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    vueDevTools(),
    AutoImport({
      resolvers: [ElementPlusResolver()],
    }),
    Components({
      resolvers: [ElementPlusResolver()],
    }),
  ],
  optimizeDeps: {
    // 自动导入的样式入口要在启动时预处理，避免首次切换页面触发整页重载。
    include: ['element-plus/es', 'element-plus/es/components/*/style/css'],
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
      // 大图矢量化和下载共用客户端的超时设置。
      '^/api/(?:identification-results/[0-9a-f]{32}|change-results/history/\\d+|binary-change-tasks/[0-9a-f]{32}/result)/vector(?:\\?|$)': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        timeout: VECTOR_EXPORT_TIMEOUT_MS,
        proxyTimeout: VECTOR_EXPORT_TIMEOUT_MS,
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
        // rewrite: (path) => path.replace(/^\/api/, ''), // 不需要，因为你的接口就是 /api 开头
      },
      '/geoserver': {
        target: 'http://localhost:8080',
        changeOrigin: true,
      },
    }
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    },
  },
})
