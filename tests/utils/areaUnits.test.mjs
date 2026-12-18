import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } },
  server: { middlewareMode: true },
})

const { convertAreaFromM2, formatAreaFromM2 } = await server.ssrLoadModule(
  '/src/utils/result/areaUnits.ts',
)

test.after(async () => {
  await server.close()
})

test('平方米唯一换算能力支持公顷、平方米和平方公里', () => {
  assert.ok(Math.abs(convertAreaFromM2(12_345.6789, 'ha') - 1.23456789) < 1e-12)
  assert.equal(convertAreaFromM2(12_345.6789, 'm2'), 12_345.6789)
  assert.equal(convertAreaFromM2(12_345.6789, 'km2'), 0.0123456789)
})

test('只在显示时按单位精度舍入', () => {
  assert.equal(formatAreaFromM2(12_345.6789, 'ha'), '1.2346')
  assert.equal(formatAreaFromM2(12_345.6789, 'm2'), '12,345.68')
  assert.equal(formatAreaFromM2(12_345.6789, 'km2'), '0.0123')
})
