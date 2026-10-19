import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadConfigFromFile } from 'vite'

const configPath = fileURLToPath(new URL('../vite.config.ts', import.meta.url))
const loaded = await loadConfigFromFile(
  { command: 'serve', mode: 'test' },
  configPath,
)
const proxy = loaded.config.server.proxy

test('识别结果代理使用短连接并设置显式超时', () => {
  const identification = proxy['/api/identification-results']

  assert.equal(identification.timeout, 30_000)
  assert.equal(identification.proxyTimeout, 30_000)
  assert.equal(identification.agent.keepAlive, false)
})

test('长时间推理和普通 API 代理各自设置连接超时', () => {
  assert.equal(proxy['/api/segment'].timeout, 600_000)
  assert.equal(proxy['/api/segment'].proxyTimeout, 600_000)
  assert.equal(proxy['/api/segment'].agent.keepAlive, true)
  assert.equal(proxy['/api'].timeout, 30_000)
  assert.equal(proxy['/api'].proxyTimeout, 30_000)
  assert.equal(proxy['/api'].agent.keepAlive, true)
})

test('GeoServer 代理保持原有目标配置', () => {
  assert.deepEqual(proxy['/geoserver'], {
    target: 'http://localhost:8080',
    changeOrigin: true,
  })
})
