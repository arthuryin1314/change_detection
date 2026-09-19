import assert from 'node:assert/strict'
import test from 'node:test'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { hmr: false, middlewareMode: true },
})

const identificationHistory = (
  await server.ssrLoadModule('/src/router/modules/identificationHistory.ts')
).default
const changeHistory = (
  await server.ssrLoadModule('/src/router/modules/changeHistory.ts')
).default

test.after(async () => {
  await server.close()
})

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{
    path: '/changeDetection',
    component: { template: '<router-view />' },
    children: [identificationHistory, changeHistory],
  }],
})

test('识别历史直达 URL 保留分页与稳定结果标识', () => {
  const resolved = router.resolve(
    '/changeDetection/identification-history?page=3&resultId=classification-17',
  )

  assert.equal(resolved.name, 'IdentificationHistory')
  assert.equal(resolved.query.page, '3')
  assert.equal(resolved.query.resultId, 'classification-17')
})

test('变化历史直达 URL 保留分页与数据库结果主键', () => {
  const resolved = router.resolve(
    '/changeDetection/change-history?page=2&resultId=41',
  )

  assert.equal(resolved.name, 'ChangeHistory')
  assert.equal(resolved.query.page, '2')
  assert.equal(resolved.query.resultId, '41')
})
