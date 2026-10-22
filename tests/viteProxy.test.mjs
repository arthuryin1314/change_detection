import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer as createHttpServer } from 'node:http'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { createServer, loadConfigFromFile } from 'vite'

const configPath = fileURLToPath(new URL('../vite.config.ts', import.meta.url))
const loaded = await loadConfigFromFile(
  { command: 'serve', mode: 'test' },
  configPath,
)
const proxy = loaded.config.server.proxy

test('PDF 报告生成超过普通 API 的 30 秒超时后仍可下载', { timeout: 45_000 }, async (t) => {
  const backend = createHttpServer((req, res) => {
    assert.equal(req.url, '/api/change-results/history/180/report.pdf?unit=ha')
    const timer = setTimeout(() => {
      res.writeHead(200, { 'Content-Type': 'application/pdf' })
      res.end('%PDF-1.4\n%%EOF')
    }, 31_000)
    res.on('close', () => clearTimeout(timer))
  })
  t.after(() => {
    backend.closeAllConnections()
    return new Promise(resolve => backend.close(resolve))
  })
  backend.listen(0, '127.0.0.1')
  await once(backend, 'listening')

  const target = `http://127.0.0.1:${backend.address().port}`
  const vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    server: {
      middlewareMode: true,
      hmr: false,
      proxy: Object.fromEntries(Object.entries(proxy).map(([path, options]) => [
        path, { ...options, target },
      ])),
    },
  })
  t.after(() => vite.close())
  const frontend = createHttpServer(vite.middlewares)
  t.after(() => {
    frontend.closeAllConnections()
    return new Promise(resolve => frontend.close(resolve))
  })
  frontend.listen(0, '127.0.0.1')
  await once(frontend, 'listening')

  const response = await fetch(
    `http://127.0.0.1:${frontend.address().port}/api/change-results/history/180/report.pdf?unit=ha`,
    { signal: AbortSignal.timeout(40_000) },
  )
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/pdf')
  assert.equal(await response.text(), '%PDF-1.4\n%%EOF')
})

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
