import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import {
  createMemoryHistory,
  createRouter,
  RouterView,
} from 'vue-router'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { hmr: false, middlewareMode: true },
})

const { useResultHistoryPage } = await server.ssrLoadModule(
  '/src/views/history/useResultHistoryPage.ts',
)

test.after(async () => {
  await server.close()
})

async function openPage(url, options) {
  let page
  const Probe = {
    async setup() {
      page = useResultHistoryPage(options)
      await page.session.load()
      return () => h('div')
    },
  }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/history', name: options.routeName, component: Probe }],
  })
  await router.push(url)
  await router.isReady()
  const app = createSSRApp({ render: () => h(RouterView) })
  app.use(router)
  await renderToString(app)
  return page
}

test('识别历史直达详情同时呈现空列表与越权详情失败状态', async () => {
  const calls = { list: [], detail: [] }
  const page = await openPage('/history?page=3&resultId=classification-17', {
    routeName: 'IdentificationHistory',
    api: {
      list: async (pageNumber, pageSize) => {
        calls.list.push({ pageNumber, pageSize })
        return { items: [], total: 0, page: pageNumber, page_size: pageSize }
      },
      get: async resultId => {
        calls.detail.push(resultId)
        throw new Error('历史记录不存在或无权访问')
      },
    },
    parseResultId: value => value,
    formatError: error => error.message,
  })

  assert.deepEqual(calls.list, [{ pageNumber: 3, pageSize: 20 }])
  assert.deepEqual(calls.detail, ['classification-17'])
  assert.equal(page.view.value.listStatus, 'empty')
  assert.equal(page.view.value.detailStatus, 'error')
  assert.equal(page.view.value.detailError, '历史记录不存在或无权访问')
})

test('变化历史直达数值主键并在刷新详情时保持原列表页', async () => {
  const calls = { list: [], detail: [] }
  const page = await openPage('/history?page=2&resultId=41', {
    routeName: 'ChangeHistory',
    api: {
      list: async (pageNumber, pageSize) => {
        calls.list.push({ pageNumber, pageSize })
        return { items: [{ result_id: 41 }], total: 21, page: pageNumber, page_size: pageSize }
      },
      get: async resultId => {
        calls.detail.push(resultId)
        return { result_id: resultId }
      },
    },
    parseResultId: value => {
      const parsed = Number(value)
      return Number.isInteger(parsed) && parsed > 0 ? parsed : null
    },
    formatError: error => error.message,
  })

  await page.session.refreshDetail()

  assert.deepEqual(calls.list, [{ pageNumber: 2, pageSize: 20 }])
  assert.deepEqual(calls.detail, [41, 41])
  assert.equal(page.view.value.page, 2)
  assert.equal(page.view.value.detail.result_id, 41)
})
