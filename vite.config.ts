import { fileURLToPath, URL } from 'node:url'
import { Agent } from 'node:http'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'

const backendAgent = new Agent({ keepAlive: true })
const identificationAgent = new Agent({ keepAlive: false })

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
  server: {
    proxy: {
      '/api/segment': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
        timeout: 600000,
        proxyTimeout: 600000,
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
