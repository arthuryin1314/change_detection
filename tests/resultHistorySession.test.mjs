import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true },
})

const { createResultHistorySession } = await server.ssrLoadModule(
  '/src/views/history/resultHistorySession.ts',
)

test.after(async () => {
  await server.close()
})

function deferred() {
  return Promise.withResolvers()
}

function setup(options = {}) {
  const calls = { list: [], detail: [] }
  const api = {
    list: async (page, pageSize) => {
      calls.list.push({ page, pageSize })
      return options.listImpl === undefined
        ? { items: [{ result_id: 'result-1' }], total: 21, page, page_size: pageSize }
        : options.listImpl(page, pageSize)
    },
    get: async resultId => {
      calls.detail.push(resultId)
      return options.detailImpl === undefined
        ? { result_id: resultId, marker: `detail-${resultId}` }
        : options.detailImpl(resultId)
    },
  }
  const session = createResultHistorySession(api, {
    initialPage: options.initialPage,
    initialResultId: options.initialResultId,
  })
  return { session, calls }
}

test('按 URL 初始页读取列表和详情，刷新后仍读取同一保存结果', async () => {
  const { session, calls } = setup({ initialPage: 2, initialResultId: 'result-1' })

  await session.load()

  assert.deepEqual(calls.list, [{ page: 2, pageSize: 20 }])
  assert.deepEqual(calls.detail, ['result-1'])
  assert.equal(session.view.value.page, 2)
  assert.equal(session.view.value.total, 21)
  assert.equal(session.view.value.selectedId, 'result-1')
  assert.equal(session.view.value.detail.marker, 'detail-result-1')

  await session.refreshDetail()
  assert.deepEqual(calls.detail, ['result-1', 'result-1'])
})

test('变化历史使用数值结果主键，刷新详情不会重读列表或触发计算', async () => {
  const { session, calls } = setup({ initialPage: 2, initialResultId: 41 })

  await session.load()
  await session.refreshDetail()

  assert.deepEqual(calls.list, [{ page: 2, pageSize: 20 }])
  assert.deepEqual(calls.detail, [41, 41])
  assert.equal(session.view.value.selectedId, 41)
})

test('翻页保留分页响应，选择变化时忽略迟到详情', async () => {
  const oldDetail = deferred()
  const { session, calls } = setup({
    detailImpl: resultId => resultId === 'old' ? oldDetail.promise : { result_id: resultId },
  })
  await session.loadList(3)
  const oldRequest = session.openDetail('old')
  await session.openDetail('new')
  oldDetail.resolve({ result_id: 'old' })
  await oldRequest

  assert.deepEqual(calls.list, [{ page: 3, pageSize: 20 }])
  assert.deepEqual(calls.detail, ['old', 'new'])
  assert.equal(session.view.value.page, 3)
  assert.equal(session.view.value.selectedId, 'new')
  assert.equal(session.view.value.detail.result_id, 'new')
})

test('单位切换只影响展示状态，关闭详情恢复原列表页', async () => {
  const { session, calls } = setup({ initialPage: 4 })
  await session.load()
  await session.openDetail('result-1')

  session.setUnit('m2')
  session.setUnit('km2')
  session.closeDetail()

  assert.equal(session.view.value.unit, 'km2')
  assert.equal(session.view.value.page, 4)
  assert.equal(session.view.value.selectedId, null)
  assert.equal(session.view.value.detail, null)
  assert.deepEqual(calls.list, [{ page: 4, pageSize: 20 }])
  assert.deepEqual(calls.detail, ['result-1'])
})

test('空列表和读取失败具有明确状态，销毁后不接收迟到响应', async () => {
  const pending = deferred()
  const { session } = setup({
    listImpl: async (page, pageSize) => ({ items: [], total: 0, page, page_size: pageSize }),
    detailImpl: resultId => resultId === 'late'
      ? pending.promise
      : Promise.reject(new Error('结果数据不完整')),
  })

  await session.load()
  assert.equal(session.view.value.listStatus, 'empty')

  await session.openDetail('broken')
  assert.equal(session.view.value.detailStatus, 'error')
  assert.equal(session.view.value.detailError, '结果数据不完整')

  const late = session.openDetail('late')
  session.destroy()
  pending.resolve({ result_id: 'late' })
  await late

  assert.equal(session.view.value.detail, null)
})
