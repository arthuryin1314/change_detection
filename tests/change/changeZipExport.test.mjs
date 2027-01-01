import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import { setImmediate, setTimeout as delay } from 'node:timers/promises'
import { createPinia } from 'pinia'
import { h, nextTick } from 'vue'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'

const http = { get: null, post: null }
globalThis.__changeZipHttp = http
const server = await createTestServer({
  plugins: [{
    name: 'change-zip-test',
    enforce: 'pre',
    load(id) {
      if (id.endsWith('/utils/http/request.ts')) return 'export default globalThis.__changeZipHttp'
      if (id.endsWith('.vue')) return compileTestComponent(id, 'change-zip-test')
    },
  }],
})

test.after(async () => {
  await server.close()
  delete globalThis.__changeZipHttp
})

function nodes(node) { return [node, ...(node.children ?? []).flatMap(nodes)] }
function textOf(node) { return (node.text ?? '') + (node.children ?? []).map(textOf).join('') }
function button(root, label) { return nodes(root).find(node => node.tag === 'button' && textOf(node).includes(label)) }
async function flush() { await setImmediate(); await nextTick() }

const running = { id: 52, result_id: '41', status: 'running', progress: 37, expires_at: null, size_bytes: null, reason: null }

async function mount(t, instances = 1) {
  const { default: ChangeZipExport } = await server.ssrLoadModule('/src/components/change/ChangeZipExport.vue')
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'owner', userInfo: { id: 11, username: 'owner' } }, users.sessionVersion)
  const app = renderer.createApp({ render: () => h('main', Array.from({ length: instances }, (_, key) => h(ChangeZipExport, { resultId: 41, key }))) })
  app.use(pinia)
  const root = { children: [] }
  app.mount(root)
  t.after(() => app.unmount())
  await flush()
  return root
}

test('结果和历史同时打开时，共享后台 ZIP 压缩百分比与已受理状态', async t => {
  let submissions = 0
  http.get = async (url, options) => {
    assert.equal(url, '/exports/change-zip')
    assert.deepEqual(options.params, { result_id: '41' })
    return null
  }
  http.post = async (url, body) => {
    assert.equal(url, '/exports/change-zip')
    assert.deepEqual(body, { result_id: '41' })
    submissions++
    return { ...running, created: true }
  }

  const root = await mount(t, 2)
  const actions = nodes(root).filter(node => node.tag === 'button' && textOf(node).includes('打包 ZIP'))
  assert.equal(actions.length, 2)
  await Promise.all(actions.map(action => action.onClick()))
  await flush()
  assert.equal(submissions, 1)
  assert.deepEqual(nodes(root).filter(node => node.tag === 'progress').map(node => node.value), [37, 37])
  assert.equal(button(root, '下载 ZIP'), undefined)
})

test('下载授权时刚好到期，重新查询后只由用户主动重打 ZIP', async t => {
  const posts = []
  const ready = { ...running, status: 'ready', progress: 100, size_bytes: 512,
    expires_at: new Date(Date.now() + 60_000).toISOString() }
  let latest = ready
  http.get = async url => {
    assert.equal(url, '/exports/change-zip')
    return latest
  }
  http.post = async (url, body) => {
    posts.push(url)
    if (url === '/exports/change-zip/52/download') {
      latest = { ...ready, status: 'expired', reason: 'ZIP 已到期，请重新打包。' }
      throw new AxiosError('Gone', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 410, data: { code: 410, message: latest.reason },
      })
    }
    assert.equal(url, '/exports/change-zip')
    assert.deepEqual(body, { result_id: '41' })
    return { ...running, id: 53, status: 'queued', progress: 0, created: true }
  }

  const root = await mount(t)
  assert.equal(nodes(root).find(node => node.tag === 'time')?.datetime, ready.expires_at)
  await button(root, '下载 ZIP').onClick()
  await flush()
  assert.deepEqual(posts, ['/exports/change-zip/52/download'])
  assert.match(textOf(root), /ZIP 已到期/)
  assert.equal(button(root, '下载 ZIP'), undefined)
  await button(root, '重新打包').onClick()
  await flush()
  assert.deepEqual(posts, ['/exports/change-zip/52/download', '/exports/change-zip'])
  assert.equal(nodes(root).find(node => node.tag === 'progress')?.value, 0)
})

test('提交回执超时但重新查询确认已受理时，显示真实进度并清除待确认提示', async t => {
  let accepted = null
  let submissions = 0
  http.get = async url => {
    assert.equal(url, '/exports/change-zip')
    return accepted
  }
  http.post = async url => {
    assert.equal(url, '/exports/change-zip')
    submissions++
    accepted = running
    throw new AxiosError('timeout', AxiosError.ECONNABORTED, { method: 'post' })
  }

  const root = await mount(t)
  await button(root, '打包 ZIP').onClick()
  await flush()
  assert.equal(submissions, 1)
  assert.equal(nodes(root).find(node => node.tag === 'progress')?.value, 37)
  assert.ok(!nodes(root).some(node => node.role === 'alert'))
})

test('压缩进度暂时查询失败时保留上次进度，并可立即查询恢复', async t => {
  let readings = 0
  http.get = async url => {
    assert.equal(url, '/exports/change-zip')
    if (++readings === 1) return running
    if (readings === 2) throw new AxiosError('network', AxiosError.ERR_NETWORK)
    return { ...running, progress: 62 }
  }
  http.post = () => assert.fail('重新查询进度不发起打包')

  const root = await mount(t)
  const progress = () => nodes(root).find(node => node.tag === 'progress')?.value
  assert.equal(progress(), 37)
  await delay(1700)
  assert.match(textOf(root), /上次查到的进度/)
  assert.equal(progress(), 37)
  await button(root, '立即查询').onClick()
  await flush()
  assert.equal(progress(), 62)
  assert.doesNotMatch(textOf(root), /上次查到的进度|网络连接失败/)
})
