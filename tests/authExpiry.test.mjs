import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

globalThis.__authExpiryTest = {
  messages: [],
  redirects: 0,
  store: {
    token: 'expired-token',
    userInfo: { id: 1 },
  },
}

const virtualModules = new Map([
  ['virtual:auth-expiry:element-plus', `
    export const ElMessage = {
      error(message) { globalThis.__authExpiryTest.messages.push(message) }
    }
  `],
  ['virtual:auth-expiry:users-store', `
    export function useUsersStore() { return globalThis.__authExpiryTest.store }
  `],
  ['virtual:auth-expiry:router', `
    export default {
      replace() {
        globalThis.__authExpiryTest.redirects += 1
        return Promise.resolve()
      }
    }
  `],
])

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  plugins: [{
    name: 'auth-expiry-test-mocks',
    resolveId(id) {
      if (virtualModules.has(id)) return `\0${id}`
    },
    load(id) {
      return virtualModules.get(id.slice(1))
    },
  }],
  resolve: {
    alias: [
      { find: 'element-plus', replacement: 'virtual:auth-expiry:element-plus' },
      { find: '@/stores/users', replacement: 'virtual:auth-expiry:users-store' },
      { find: '@/router', replacement: 'virtual:auth-expiry:router' },
      { find: '@', replacement: fileURLToPath(new URL('../src', import.meta.url)) },
    ],
  },
  server: { middlewareMode: true },
})

const { default: request } = await server.ssrLoadModule('/src/utils/request.ts')

test.after(async () => {
  await server.close()
})

test('两个错峰 401 只提示和跳转一次', async () => {
  request.defaults.adapter = config => new Promise((resolve, reject) => {
    const delay = config.url === '/images' ? 0 : 10
    setTimeout(() => reject({
      config,
      response: {
        status: 401,
        data: { detail: '登录过期' },
      },
    }), delay)
  })

  await Promise.allSettled([
    request.get('/images'),
    request.get('/models/list'),
  ])
  await new Promise(resolve => setTimeout(resolve, 20))

  assert.deepEqual(globalThis.__authExpiryTest.messages, [
    '登录已过期，请重新登录',
  ])
  assert.equal(globalThis.__authExpiryTest.redirects, 1)
})

test('识别页不再为请求错误追加目录加载失败提示', async () => {
  const source = await readFile(
    new URL('../src/views/identification/index.vue', import.meta.url),
    'utf8',
  )

  assert.doesNotMatch(source, /获取影像或模型列表失败/)
})
