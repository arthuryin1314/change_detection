import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AxiosError } from 'axios'
import { createPinia } from 'pinia'
import { h, nextTick } from 'vue'
import { compileTestComponent, createTestServer, sourceRoot } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'

globalThis.__authExpiryTest = {
  messages: [],
  redirects: 0,
  store: {
    token: 'expired-token',
    userInfo: { id: 1 },
    sessionVersion: 0,
    endSession(version) {
      if (this.sessionVersion !== version || !this.token) return false
      this.sessionVersion++
      this.token = null
      this.userInfo = null
      return true
    },
  },
}

const virtualModules = new Map([
  ['virtual:auth-expiry:element-plus', `
    export const ElMessage = {
      error(message) { globalThis.__authExpiryTest.messages.push(message) },
      success(message) { globalThis.__authExpiryTest.messages.push(message) },
    }
    export const ElMessageBox = { confirm() { return globalThis.__authExpiryTest.confirm() } }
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

const server = await createTestServer({
  plugins: [{
    name: 'auth-expiry-test-mocks',
    resolveId(id) {
      if (virtualModules.has(id)) return `\0${id}`
    },
    load(id) {
      if (virtualModules.has(id.slice(1))) return virtualModules.get(id.slice(1))
      if (id.endsWith('.vue')) return compileTestComponent(id, 'auth-expiry-test')
    },
  }],
  resolve: {
    alias: [
      { find: 'element-plus', replacement: 'virtual:auth-expiry:element-plus' },
      { find: '@/stores/users', replacement: 'virtual:auth-expiry:users-store' },
      { find: '@/router', replacement: 'virtual:auth-expiry:router' },
      { find: '@', replacement: sourceRoot },
    ],
  },
})

const { default: request } = await server.ssrLoadModule('/src/utils/http/request.ts')
const { getDownloadError } = await server.ssrLoadModule('/src/utils/http/apiError.ts')
const { default: ImageCatalog } = await server.ssrLoadModule('/src/views/image/components/ImageCatalog.vue')

function findNode(node, tag, matches = () => true) {
  return node.tag === tag && matches(node) ? node : node.children?.map(child => findNode(child, tag, matches)).find(Boolean)
}

async function mountCatalog(context, adapter) {
  const state = globalThis.__authExpiryTest
  state.messages.length = 0
  state.redirects = 0
  state.store.token = 'expired-token'
  state.store.userInfo = { id: 1 }
  request.defaults.adapter = adapter
  context.mock.method(console, 'error', () => {})
  const root = { children: [] }
  const app = renderer.createApp(ImageCatalog)
  app.use(createPinia())
  for (const tag of ['el-card', 'el-input', 'el-button', 'el-tag', 'el-table', 'el-table-column', 'el-pagination']) {
    app.component(tag, (_, { attrs, slots }) => h(tag, attrs, [
      slots.header?.(),
      tag === 'el-table-column'
        ? slots.default?.({ row: { id: 7, image_name: '待删除影像' } })
        : slots.default?.(),
    ]))
  }
  app.mount(root)
  context.after(() => app.unmount())
  await setImmediate()
  await nextTick()
  return root
}

for (const waitForConfirmation of [true, false]) {
  test(`影像删除在换号后丢弃旧${waitForConfirmation ? '确认' : '请求结果'}`, async context => {
    const state = globalThis.__authExpiryTest
    const pending = Promise.withResolvers()
    state.confirm = async () => {
      if (waitForConfirmation) await pending.promise
    }
    const paths = []
    const root = await mountCatalog(context, async config => {
      paths.push(config.url)
      if (config.method === 'delete') await pending.promise
      return {
        status: 200, headers: {}, config,
        data: { data: config.method === 'delete' ? { id: 7 } : { items: [], total: 0 } },
      }
    })

    findNode(root, 'el-button', node => node.type === 'danger').onClick()
    await setImmediate()
    state.store.sessionVersion++
    state.store.token = 'next-token'
    pending.resolve()
    await setImmediate()

    assert.deepEqual(paths, waitForConfirmation ? ['/images'] : ['/images', '/images/delete/7'])
    assert.deepEqual(state.messages, [])
  })
}

test.after(async () => {
  await server.close()
  delete globalThis.__authExpiryTest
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

test('影像目录登录过期只显示登录提示并跳转一次', async context => {
  await mountCatalog(context, async config => {
    throw new AxiosError('请求失败', undefined, config, undefined, {
      status: 401, data: { detail: '登录过期' }, headers: {}, config,
    })
  })
  assert.deepEqual([...globalThis.__authExpiryTest.messages], ['登录已过期，请重新登录'])
  assert.equal(globalThis.__authExpiryTest.redirects, 1)
})

test('下载收到当前会话的两个 Blob 401 时只提示登录一次，调用方不追加错误', async () => {
  const state = globalThis.__authExpiryTest
  state.messages.length = 0
  state.redirects = 0
  state.store.token = 'expired-token'
  request.defaults.adapter = async config => {
    throw new AxiosError('Request failed with status code 401', undefined, config, undefined, {
      status: 401, headers: {}, config,
      data: new Blob([JSON.stringify({ message: 'token过期或无效' })], { type: 'application/json' }),
    })
  }
  const options = { responseType: 'blob', silentError: true }
  const results = await Promise.allSettled([
    request.get('/change-results/history/9/report.pdf', options),
    request.get('/change-results/history/9/vector', options),
  ])
  assert.deepEqual(results.map(result => result.status), ['rejected', 'rejected'])
  const failures = await Promise.all(results.map(result => getDownloadError(result.reason, '下载失败')))
  assert.deepEqual(failures, [null, null])
  assert.deepEqual(state.messages, ['登录已过期，请重新登录'])
  assert.equal(state.redirects, 1)
})

test('旧账号的 Blob 401 迟到时不提示、不清除新账号', async () => {
  const state = globalThis.__authExpiryTest
  state.messages.length = 0
  state.redirects = 0
  state.store.token = 'previous-token'
  const pending = Promise.withResolvers()
  request.defaults.adapter = async config => {
    await pending.promise
    throw new AxiosError('Request failed with status code 401', undefined, config, undefined, {
      status: 401, headers: {}, config, data: new Blob(),
    })
  }
  const response = request.get('/change-results/history/9/download.zip', {
    responseType: 'blob', silentError: true,
  })
  state.store.sessionVersion += 1
  state.store.token = 'current-token'
  pending.resolve()
  await assert.rejects(response, { code: 'ERR_CANCELED' })
  assert.deepEqual(state.messages, [])
  assert.equal(state.redirects, 0)
  assert.equal(state.store.token, 'current-token')
})

for (const [status, message] of [[403, '没有影像访问权限'], [500, '服务暂时不可用'], [null, 'Network Error']]) {
  test(`影像目录遇到 ${status ?? '网络故障'} 保留真实提示并可重新加载`, async context => {
    const root = await mountCatalog(context, async config => {
      if (status === null) throw new AxiosError(message, 'ERR_NETWORK', config)
      throw new AxiosError('请求失败', undefined, config, undefined, {
        status, data: { detail: message }, headers: {}, config,
      })
    })
    assert.deepEqual([...globalThis.__authExpiryTest.messages], [message])
    assert.equal(globalThis.__authExpiryTest.redirects, 0)

    request.defaults.adapter = async config => ({
      status: 200, data: { data: { items: [{ id: 7, image_name: '恢复后的影像' }], total: 1 } },
      headers: {}, config,
    })
    await findNode(root, 'el-pagination').onCurrentChange(2)
    await nextTick()
    assert.deepEqual(findNode(root, 'el-table').data, [{ id: 7, image_name: '恢复后的影像' }])
  })
}

test('识别页不再为请求错误追加目录加载失败提示', async () => {
  const source = await readFile(
    new URL('../../src/views/identification/detection/index.vue', import.meta.url),
    'utf8',
  )

  assert.doesNotMatch(source, /获取影像或模型列表失败/)
})
