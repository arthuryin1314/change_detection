import assert from 'node:assert/strict'
import test from 'node:test'
import { createServer as createHttpServer } from 'node:http'
import { EventEmitter, once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { Buffer } from 'node:buffer'
import { createServer, loadConfigFromFile } from 'vite'

const configPath = fileURLToPath(new URL('../../vite.config.ts', import.meta.url))
const loaded = await loadConfigFromFile(
  { command: 'serve', mode: 'test' },
  configPath,
)
const proxy = loaded.config.server.proxy

function firstMatchingProxyKey(path) {
  return Object.keys(proxy).find(key =>
    key.startsWith('^') ? new RegExp(key).test(path) : path.startsWith(key))
}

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
    const key = firstMatchingProxyKey(path)
    assert.equal(proxy[key].timeout, 1_800_000)
    assert.equal(proxy[key].proxyTimeout, 1_800_000)
  }
})

test('后台矢量领取和原生下载共享大文件代理，查询与受理使用普通代理', () => {
  for (const path of ['/api/exports/27/download', '/api/exports/27/download/file/its_grant-01']) {
    const key = firstMatchingProxyKey(path)
    assert.equal(proxy[key].timeout, 1_800_000)
    assert.equal(proxy[key].proxyTimeout, 1_800_000)
  }
  assert.equal(firstMatchingProxyKey('/api/exports/vector'), '/api')
  assert.equal(firstMatchingProxyKey('/api/exports/27'), '/api')
})

test('分类 ZIP 受理、领取和原生下载使用大文件代理', () => {
  for (const path of [
    '/api/exports/change-zip',
    '/api/exports/change-zip/27/download',
    '/api/exports/change-zip/27/download/file/its_grant-01',
  ]) {
    const key = firstMatchingProxyKey(path)
    assert.equal(proxy[key].timeout, 1_800_000)
    assert.equal(proxy[key].proxyTimeout, 1_800_000)
  }
})

test('受限流的影像分片和保存可以超过普通代理超时，列表和轻量编辑沿用原超时', async t => {
  const backend = createHttpServer((_req, res) => {
    const timer = setTimeout(() => res.end('ok'), 150)
    res.on('close', () => clearTimeout(timer))
  })
  backend.listen(0, '127.0.0.1')
  await once(backend, 'listening')
  t.after(() => new Promise(resolve => backend.close(resolve)))
  const vite = await createServer({
    configFile: false,
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true },
    server: {
      middlewareMode: true,
      hmr: false,
      proxy: {
        '/api': {
          ...proxy['/api'],
          target: `http://127.0.0.1:${backend.address().port}`,
          timeout: 40,
          proxyTimeout: 40,
        },
      },
    },
  })
  t.after(() => vite.close())
  const frontend = createHttpServer(vite.middlewares)
  frontend.listen(0, '127.0.0.1')
  await once(frontend, 'listening')
  t.after(() => new Promise(resolve => frontend.close(resolve)))

  const fetchImage = (path, method, tracked = false) => fetch(`http://127.0.0.1:${frontend.address().port}${path}`, {
    method,
    headers: tracked ? { 'X-Heavy-Task-Id': '6a054eb1-8d69-46f1-8ece-9c62ccf67668' } : undefined,
    signal: AbortSignal.timeout(5000),
  })
  const results = await Promise.allSettled([
    fetchImage('/api/images/uploads/upload-1/chunks/0', 'PUT', true),
    fetchImage('/api/images', 'POST', true),
    fetchImage('/api/images/42', 'PUT', true),
    fetchImage('/api/images?page=1', 'GET'),
    fetchImage('/api/images/42', 'PUT'),
  ])
  const statuses = results.map(result => result.status === 'fulfilled' ? result.value.ok : false)
  assert.deepEqual(statuses, [true, true, true, false, false])
})

test('影像分片代理保留新分片大小所需的最低传输时间', async () => {
  const events = new EventEmitter()
  proxy['/api'].configure(events)
  const timeouts = []
  const outgoing = { setTimeout: timeout => timeouts.push(timeout) }
  const incoming = {
    method: 'PUT', url: '/api/images/uploads/upload-1/chunks/0',
    headers: { 'x-heavy-task-id': '6a054eb1-8d69-46f1-8ece-9c62ccf67668' },
    setTimeout: timeout => timeouts.push(timeout),
  }

  events.emit('proxyReq', outgoing, incoming)
  await Promise.resolve()
  assert.equal(timeouts.length, 2)
  assert.ok(timeouts.every(timeout => timeout >= 192_000))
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
  const deletion = firstMatchingProxyKey('/api/users/deleteUser')
  assert.notEqual(deletion, '/api')
  assert.equal(firstMatchingProxyKey('/api/users/deleteUser?test=1'), deletion)
  assert.equal(firstMatchingProxyKey('/api/users/info'), '/api')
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

test('影像地图经过后端 API，旧 GeoServer 地址无法通过开发代理直通', () => {
  assert.equal(firstMatchingProxyKey('/api/images/7/map?layer_name=river'), '/api')
  assert.equal(firstMatchingProxyKey('/geoserver/wms'), undefined)
})
