import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer as createHttpServer } from 'node:http'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { Buffer } from 'node:buffer'
import { createServer, loadConfigFromFile } from 'vite'

const configPath = fileURLToPath(new URL('../../vite.config.ts', import.meta.url))
const loaded = await loadConfigFromFile(
  { command: 'serve', mode: 'test' },
  configPath,
)
const proxy = loaded.config.server.proxy

for (const scenario of [
  { name: 'PDF 报告生成超过普通 API 的 30 秒超时后仍可下载', path: '/api/change-results/history/180/report.pdf?unit=ha', contentType: 'application/pdf', response: '%PDF-1.4\n%%EOF', upload: false },
  { name: '二值 PDF 报告生成超过 30 秒后仍可下载', path: '/api/binary-change-tasks/0123456789abcdef0123456789abcdef/result/report.pdf', contentType: 'application/pdf', response: '%PDF-1.4\n%%EOF', upload: false },
  { name: '识别矢量生成超过 30 秒后仍可下载', path: '/api/identification-results/0123456789abcdef0123456789abcdef/vector?format=gpkg', contentType: 'application/geopackage+sqlite3', response: 'vector', upload: false },
  { name: '分类变化矢量生成超过 30 秒后仍可下载', path: '/api/change-results/history/180/vector?format=shp', contentType: 'application/zip', response: 'vector', upload: false },
  { name: '二值变化矢量生成超过 30 秒后仍可下载', path: '/api/binary-change-tasks/0123456789abcdef0123456789abcdef/result/vector?format=gpkg', contentType: 'application/geopackage+sqlite3', response: 'vector', upload: false },
  { name: '模型包上传超过普通 API 的 30 秒超时后仍收到成功结果', path: '/api/models/upload', contentType: 'application/json', response: '{"data":{"version_id":21}}', upload: true },
]) {
  test(scenario.name, { timeout: 45_000 }, async (t) => {
    const backend = createHttpServer(async (req, res) => {
      assert.equal(req.url, scenario.path)
      if (scenario.upload) {
        assert.equal(req.method, 'POST')
        assert.match(req.headers['content-type'], /^multipart\/form-data; boundary=/)
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        assert.match(Buffer.concat(chunks).toString(), /filename="model.zip"/)
      }
      const timer = setTimeout(() => {
        res.writeHead(200, { 'Content-Type': scenario.contentType })
        res.end(scenario.response)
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

    const body = new FormData()
    body.append('file', new File(['zip'], 'model.zip'))
    const response = await fetch(
      `http://127.0.0.1:${frontend.address().port}${scenario.path}`,
      { signal: AbortSignal.timeout(40_000), ...(scenario.upload ? { method: 'POST', body } : {}) },
    )
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), scenario.contentType)
    assert.equal(await response.text(), scenario.response)
  })
}

test('三种矢量下载均优先匹配三十分钟超时的代理', () => {
  for (const path of [
    '/api/identification-results/0123456789abcdef0123456789abcdef/vector?format=gpkg',
    '/api/change-results/history/192/vector?format=shp',
    '/api/binary-change-tasks/0123456789abcdef0123456789abcdef/result/vector?format=shp',
  ]) {
    const key = Object.keys(proxy).find(prefix =>
      prefix.startsWith('^') ? new RegExp(prefix).test(path) : path.startsWith(prefix))
    assert.equal(proxy[key].timeout, 1_800_000)
    assert.equal(proxy[key].proxyTimeout, 1_800_000)
  }
})

test('识别结果代理使用短连接并设置显式超时', () => {
  const identification = proxy['/api/identification-results']

  assert.equal(identification.timeout, 30_000)
  assert.equal(identification.proxyTimeout, 30_000)
  assert.equal(identification.agent.keepAlive, false)
})

test('模型包上传使用独立十分钟预算，匹配上传客户端而不经过普通 API 代理', () => {
  const upload = proxy['/api/models/upload']
  assert.ok(upload)
  assert.equal(upload.timeout, 600_000)
  assert.equal(upload.proxyTimeout, 600_000)
  assert.ok(Object.keys(proxy).indexOf('/api/models/upload') < Object.keys(proxy).indexOf('/api'))
})

test('注销代理先于普通 API 匹配，且允许客户端先报告超时', () => {
  const keys = Object.keys(proxy)
  const match = path => keys.find(key =>
    key.startsWith('^') ? new RegExp(key).test(path) : path.startsWith(key))
  const deletion = match('/api/users/deleteUser')
  assert.notEqual(deletion, '/api')
  assert.equal(match('/api/users/deleteUser?test=1'), deletion)
  assert.equal(match('/api/users/info'), '/api')
  assert.ok(proxy[deletion].timeout >= 65_000)
  assert.ok(proxy[deletion].proxyTimeout >= 65_000)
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
