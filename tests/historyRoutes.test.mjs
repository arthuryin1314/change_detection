import assert from 'node:assert/strict'
import test from 'node:test'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { hmr: false, middlewareMode: true },
})

const changeDetectionRoutes = (
  await server.ssrLoadModule('/src/router/modules/changeDetection.ts')
).default

test.after(async () => {
  await server.close()
})

const router = createRouter({
  history: createMemoryHistory(),
  routes: [changeDetectionRoutes],
})

test('地物分类对比和二值变化检测各有一个独立入口，且沿用旧分类地址', () => {
  const classification = router.resolve('/changeDetection/change')
  assert.equal(classification.name, 'Change')
  assert.equal(classification.meta.title, '地物分类对比')

  const binary = router.resolve('/changeDetection/binary-change')
  assert.equal(binary.name, 'BinaryChange')
  assert.equal(binary.meta.title, '二值变化检测')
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
