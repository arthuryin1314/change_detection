import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { setImmediate } from 'node:timers/promises'
import { AxiosError } from 'axios'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createServer, transformWithEsbuild } from 'vite'
import { createRenderer, h, nextTick } from 'vue'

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
    export const ElMessageBox = {}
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
    async load(id) {
      if (virtualModules.has(id.slice(1))) return virtualModules.get(id.slice(1))
      if (id.endsWith('.vue')) {
        const { descriptor } = parse(await readFile(id, 'utf8'))
        return (await transformWithEsbuild(
          compileScript(descriptor, { id: 'auth-expiry-test', inlineTemplate: true }).content,
          id + '.ts', { loader: 'ts' },
        )).code
      }
    },
  }],
  resolve: {
    alias: [
      { find: 'element-plus', replacement: 'virtual:auth-expiry:element-plus' },
      { find: '@/stores/users', replacement: 'virtual:auth-expiry:users-store' },
      { find: '@/router', replacement: 'virtual:auth-expiry:router' },
      { find: '@', replacement: fileURLToPath(new URL('../../src', import.meta.url)) },
    ],
  },
  server: { middlewareMode: true, ws: false },
})

const { default: request } = await server.ssrLoadModule('/src/utils/http/request.ts')
const { default: ImageCatalog } = await server.ssrLoadModule('/src/views/database/components/ImageCatalog.vue')
const renderer = createRenderer({
  createElement: tag => ({ tag, children: [] }),
  createText: text => ({ text }), createComment: text => ({ text }),
  setText: (node, text) => { node.text = text }, setElementText: (node, text) => { node.text = text },
  parentNode: node => node.parent,
  nextSibling: node => node.parent.children[node.parent.children.indexOf(node) + 1] || null,
  patchProp: (node, key, previous, value) => { node[key] = value },
  insert(node, parent, anchor = null) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = parent
    parent.children.splice(anchor === null ? parent.children.length : parent.children.indexOf(anchor), 0, node)
  },
  remove(node) { node.parent.children.splice(node.parent.children.indexOf(node), 1) },
})

function findNode(node, tag) {
  return node.tag === tag ? node : node.children?.map(child => findNode(child, tag)).find(Boolean)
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
  for (const tag of ['el-card', 'el-input', 'el-button', 'el-tag', 'el-table', 'el-table-column', 'el-pagination']) {
    app.component(tag, (_, { attrs, slots }) => h(tag, attrs, [
      slots.header?.(), tag === 'el-table-column' ? undefined : slots.default?.(),
    ]))
  }
  app.mount(root)
  context.after(() => app.unmount())
  await setImmediate()
  await nextTick()
  return root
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
    new URL('../../src/views/identification/index.vue', import.meta.url),
    'utf8',
  )

  assert.doesNotMatch(source, /获取影像或模型列表失败/)
})
