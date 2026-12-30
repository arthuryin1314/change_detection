import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { createTestServer } from '../support/vite.mjs'

const fixtures = {
  authorize: null,
  calls: [],
  created: false,
  finished: false,
  browserSessionCurrent: true,
}
globalThis.__vectorDownloadTest = fixtures

const server = await createTestServer({ plugins: [{
  name: 'vector-export-download-test',
  enforce: 'pre',
  load(id) {
    if (id.endsWith('/stores/users.ts')) return `
      import { defineStore } from 'pinia'; import { ref } from 'vue';
      export const useUsersStore = defineStore('users', () => {
        const token = ref('current'); const userInfo = ref({ id: 27 }); const sessionVersion = ref(0);
        const isBrowserSessionCurrent = () => token.value === 'current' && globalThis.__vectorDownloadTest.browserSessionCurrent;
        return { token, userInfo, sessionVersion, isPersistedSessionCurrent: isBrowserSessionCurrent, isBrowserSessionCurrent };
      })`
    if (id.endsWith('/api/result/vectorExport.ts')) return `
      const fixtures = globalThis.__vectorDownloadTest;
      let query;
      const item = status => ({ ...query, id: 9, status, expires_at: null, size_bytes: null, reason: null });
      export async function submitVectorExport(request) {
        query = request;
        const created = !fixtures.created;
        fixtures.created = true;
        return { item: item('queued'), created };
      }
      export async function findVectorExport() { return item(fixtures.finished ? 'ready' : 'running') }
      export async function getVectorExport(id) { fixtures.calls.push(['query', id]); return item(fixtures.finished ? 'ready' : 'running') }
      export async function authorizeVectorDownload(id) {
        fixtures.calls.push(['authorize', id]);
        if (fixtures.authorize !== null) await fixtures.authorize;
        return '/api/exports/9/download/file/nonce';
      }`
  },
}] })
test.after(() => { delete globalThis.__vectorDownloadTest; return server.close() })

const request = { source: 'identification', result_id: 'saved-result', format: 'gpkg' }
const url = '/api/exports/9/download/file/nonce'

function mount(t) {
  fixtures.calls.length = 0
  fixtures.created = false
  fixtures.finished = false
  fixtures.browserSessionCurrent = true
  fixtures.authorize = null
  const downloaded = []
  globalThis.document = { createElement: () => ({ click() { downloaded.push(this.href) } }) }
  t.after(() => { delete globalThis.document })
  const pinia = createPinia()
  setActivePinia(pinia)
  return downloaded
}

test('同时提交后只有创建任务的标签页自动领取，打开旧消息仍可主动下载', async t => {
  const { useVectorExportsStore } = await server.ssrLoadModule('/src/stores/vectorExports.ts')
  const downloaded = mount(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = useVectorExportsStore()
  await store.submit(request)
  const otherTab = useVectorExportsStore(createPinia())
  await otherTab.submit(request)
  t.mock.timers.tick(1500)
  await setImmediate()
  assert.deepEqual(downloaded, [])
  fixtures.finished = true
  t.mock.timers.tick(1500)
  await setImmediate()
  assert.deepEqual(downloaded, [url])

  setActivePinia(createPinia())
  const refreshedPage = useVectorExportsStore()
  t.mock.timers.tick(4500)
  await setImmediate()
  assert.deepEqual(downloaded, [url])
  await refreshedPage.download(9)
  assert.deepEqual(downloaded, [url, url])
})

test('自动下载授权期间切换账号，旧页面不能启动下载', async t => {
  const { useVectorExportsStore } = await server.ssrLoadModule('/src/stores/vectorExports.ts')
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const downloaded = mount(t)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  await useVectorExportsStore().submit(request)
  fixtures.finished = true
  const grant = Promise.withResolvers()
  fixtures.authorize = grant.promise
  t.mock.timers.tick(1500)
  await setImmediate()
  assert.deepEqual(fixtures.calls, [['query', 9], ['authorize', 9]])

  const users = useUsersStore()
  users.sessionVersion++
  users.userInfo = { id: 28 }
  grant.resolve()
  await setImmediate()
  assert.deepEqual(downloaded, [])
})

test('其他标签切换账号后，旧页手动领取不启动浏览器下载或再次授权', async t => {
  const { useVectorExportsStore } = await server.ssrLoadModule('/src/stores/vectorExports.ts')
  const downloaded = mount(t)
  const store = useVectorExportsStore()
  const grant = Promise.withResolvers()
  fixtures.authorize = grant.promise
  const oldRequest = store.download(9)
  fixtures.browserSessionCurrent = false
  grant.resolve()
  await assert.rejects(oldRequest, /登录状态已变更/)
  await assert.rejects(store.download(9), /登录状态已变更/)
  assert.deepEqual(fixtures.calls, [['authorize', 9]])
  assert.deepEqual(downloaded, [])
})
