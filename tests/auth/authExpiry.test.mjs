import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AxiosError, CanceledError } from 'axios'
import { createPinia } from 'pinia'
import { h, nextTick, shallowReactive } from 'vue'
import { compileTestComponent, createTestServer, sourceRoot } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'
import { pdfFile, pngFile, tiffFile, zipFile } from '../support/responseFile.mjs'

globalThis.__authExpiryTest = {
  messages: [],
  redirects: 0,
  store: shallowReactive({
    token: 'expired-token',
    userInfo: { id: 1 },
    sessionVersion: 0,
    endSession(version) {
      if (this.sessionVersion !== version || !this.token) return false
      this.sessionVersion++
      this.token = null
      this.userInfo = null
      return true
    },
  }),
}

const virtualModules = new Map([
  ['virtual:auth-expiry:element-plus', `
    export const ElMessage = {
      error(message) { globalThis.__authExpiryTest.messages.push(message) },
      success(message) { globalThis.__authExpiryTest.messages.push(message) },
    }
  `],
  ['virtual:auth-expiry:users-store', `
    export function useUsersStore() { return globalThis.__authExpiryTest.store }
  `],
  ['virtual:auth-expiry:router', `
    export default {
      replace() {
        globalThis.__authExpiryTest.redirects += 1
        return Promise.resolve()
      }
    }
  `],
])

const server = await createTestServer({
  plugins: [{
    name: 'auth-expiry-test-mocks',
    resolveId(id) {
      if (virtualModules.has(id)) return `\0${id}`
    },
    load(id) {
      if (virtualModules.has(id.slice(1))) return virtualModules.get(id.slice(1))
      if (id.endsWith('.vue')) return compileTestComponent(id, 'auth-expiry-test')
    },
  }],
  resolve: {
    alias: [
      { find: 'element-plus', replacement: 'virtual:auth-expiry:element-plus' },
      { find: '@/stores/users', replacement: 'virtual:auth-expiry:users-store' },
      { find: /^@\/router$/u, replacement: 'virtual:auth-expiry:router' },
      { find: '@', replacement: sourceRoot },
    ],
  },
})

const { default: request } = await server.ssrLoadModule('/src/utils/http/request.ts')
const { getDownloadError, getRequestError } = await server.ssrLoadModule('/src/utils/http/apiError.ts')
const {
  getChangeReport, getChangeHistoryArtifact, getChangeHistoryDownloadZip,
} = await server.ssrLoadModule('/src/api/change/classification.ts')
const { renderIdentificationResult } = await server.ssrLoadModule('/src/api/identification/results.ts')
const { authorizeVectorDownload } = await server.ssrLoadModule('/src/api/result/vectorExport.ts')
const { classificationRenderError } = await server.ssrLoadModule('/src/utils/map/classificationRender.ts')
const { default: ImageCatalog } = await server.ssrLoadModule('/src/views/image/components/ImageCatalog.vue')

function findNode(node, tag, matches = () => true) {
  return node.tag === tag && matches(node) ? node : node.children?.map(child => findNode(child, tag, matches)).find(Boolean)
}

async function mountCatalog(context, adapter) {
  const state = globalThis.__authExpiryTest
  state.messages.length = 0
  state.redirects = 0
  state.store.token = 'expired-token'
  state.store.userInfo = { id: 1 }
  request.defaults.adapter = adapter
  context.mock.method(console, 'error', () => {})
  const root = { children: [] }
  const app = renderer.createApp(ImageCatalog)
  app.use(createPinia())
  for (const tag of ['el-card', 'el-input', 'el-button', 'el-tag', 'el-table', 'el-table-column', 'el-pagination', 'el-dialog']) {
    app.component(tag, (_, { attrs, slots }) => h(tag, attrs, [
      slots.header?.(),
      tag === 'el-table-column'
        ? slots.default?.({ row: { id: 7, image_name: '待删除影像', image_version: 'original-version' } })
        : slots.default?.(),
      slots.footer?.(),
      tag === 'el-table' && attrs.data.length === 0 ? h('span', attrs['empty-text'] ?? 'No Data') : null,
    ]))
  }
  app.mount(root)
  context.after(() => app.unmount())
  await setImmediate()
  await nextTick()
  return root
}

for (const waitForConfirmation of [true, false]) {
  test(`影像删除在换号后丢弃旧${waitForConfirmation ? '确认' : '请求结果'}`, async context => {
    const state = globalThis.__authExpiryTest
    const pending = Promise.withResolvers()
    const paths = []
    const root = await mountCatalog(context, async config => {
      paths.push(config.url)
      if (config.method === 'delete') await pending.promise
      const data = config.url.endsWith('/mutation-preview')
        ? { image_id: 7, image_version: 'original-version', references: [] }
        : config.method === 'delete' ? { id: 7 } : { items: [], total: 0 }
      return {
        status: 200, headers: {}, config,
        data: { data },
      }
    })

    findNode(root, 'el-button', node => node.type === 'danger').onClick()
    await setImmediate()
    const confirm = findNode(root, 'el-button', node => node.children.some(child => child.text?.trim() === '确认删除'))
    assert.ok(confirm)
    if (!waitForConfirmation) void confirm.onClick()
    await setImmediate()
    state.store.sessionVersion++
    state.store.token = 'next-token'
    if (waitForConfirmation) await confirm.onClick()
    pending.resolve()
    await setImmediate()

    assert.deepEqual(paths, waitForConfirmation
      ? ['/images', '/images/7/mutation-preview']
      : ['/images', '/images/7/mutation-preview', '/images/delete/7'])
    assert.deepEqual(state.messages, [])
  })
}

test.after(async () => {
  await server.close()
  delete globalThis.__authExpiryTest
})

test('两个错峰 401 只提示和跳转一次', async () => {
  request.defaults.adapter = config => new Promise((resolve, reject) => {
    const delay = config.url === '/images' ? 0 : 10
    setTimeout(() => reject({
      config,
      response: {
        status: 401,
        data: { detail: '登录过期' },
      },
    }), delay)
  })

  await Promise.allSettled([
    request.get('/images'),
    request.get('/models/list'),
  ])
  await new Promise(resolve => setTimeout(resolve, 20))

  assert.deepEqual(globalThis.__authExpiryTest.messages, [
    '登录已过期，请重新登录',
  ])
  assert.equal(globalThis.__authExpiryTest.redirects, 1)
})

test('影像目录登录过期只显示登录提示并跳转一次', async context => {
  await mountCatalog(context, async config => {
    throw new AxiosError('请求失败', undefined, config, undefined, {
      status: 401, data: { detail: '登录过期' }, headers: {}, config,
    })
  })
  assert.deepEqual([...globalThis.__authExpiryTest.messages], ['登录已过期，请重新登录'])
  assert.equal(globalThis.__authExpiryTest.redirects, 1)
})

test('影像目录查询等待和失败时保留提示，重试确认为空后才显示暂无影像', async context => {
  const pending = Promise.withResolvers()
  const root = await mountCatalog(context, config => pending.promise.then(() => {
    throw new AxiosError('Network Error', 'ERR_NETWORK', config)
  }))

  const emptyText = () => findNode(findNode(root, 'el-table'), 'span')?.text
  assert.equal(findNode(root, 'p', node => node.role === 'status').text.trim(), '正在查询影像…')
  assert.equal(emptyText(), '')
  assert.ok(!findNode(root, 'el-tag'), '总数尚未确认')

  pending.resolve()
  await setImmediate()
  assert.equal(emptyText(), '')
  assert.ok(!findNode(root, 'el-tag'), '查询失败时仍无法确认总数')
  const retry = findNode(root, 'el-button', node => node.children.some(child => child.text?.trim() === '重试查询影像'))
  assert.ok(retry)

  request.defaults.adapter = async config => ({
    status: 200, headers: {}, config, data: { data: { items: [], total: 0 } },
  })
  await retry.onClick()
  await nextTick()
  assert.equal(emptyText(), '暂无影像')
  assert.equal(findNode(root, 'el-tag').children.map(node => node.text).join('').trim(), '共 0 张影像')
})

test('下载收到当前会话的两个 Blob 401 时只提示登录一次，调用方不追加错误', async () => {
  const state = globalThis.__authExpiryTest
  state.messages.length = 0
  state.redirects = 0
  state.store.token = 'expired-token'
  request.defaults.adapter = async config => {
    throw new AxiosError('Request failed with status code 401', undefined, config, undefined, {
      status: 401, headers: {}, config,
      data: new Blob([JSON.stringify({ message: 'token过期或无效' })], { type: 'application/json' }),
    })
  }
  const options = { responseType: 'blob', silentError: true }
  const results = await Promise.allSettled([
    request.get('/change-results/history/9/report.pdf', options),
    request.get('/change-results/history/9/vector', options),
  ])
  assert.deepEqual(results.map(result => result.status), ['rejected', 'rejected'])
  const failures = await Promise.all(results.map(result => getDownloadError(result.reason, '下载失败')))
  assert.deepEqual(failures, [null, null])
  assert.deepEqual(state.messages, ['登录已过期，请重新登录'])
  assert.equal(state.redirects, 1)
})

test('旧账号的 Blob 401 迟到时不提示、不清除新账号', async () => {
  const state = globalThis.__authExpiryTest
  state.messages.length = 0
  state.redirects = 0
  state.store.token = 'previous-token'
  const pending = Promise.withResolvers()
  request.defaults.adapter = async config => {
    await pending.promise
    throw new AxiosError('Request failed with status code 401', undefined, config, undefined, {
      status: 401, headers: {}, config, data: new Blob(),
    })
  }
  const response = request.get('/change-results/history/9/download.zip', {
    responseType: 'blob', silentError: true,
  })
  state.store.sessionVersion += 1
  state.store.token = 'current-token'
  pending.resolve()
  await assert.rejects(response, { code: 'ERR_CANCELED' })
  assert.deepEqual(state.messages, [])
  assert.equal(state.redirects, 0)
  assert.equal(state.store.token, 'current-token')
})

test('已确认的内部异常使用统一文案，并保留已知状态和维护关联', async () => {
  const state = globalThis.__authExpiryTest
  state.messages.length = 0
  request.defaults.adapter = async config => {
    throw new AxiosError('Request failed with status code 500', AxiosError.ERR_BAD_RESPONSE, config, undefined, {
      status: 500, headers: {}, config,
      data: {
        code: 500,
        message: 'Traceback: /srv/internal/worker.py',
        data: { error_code: 'INTERNAL_ERROR', trace_id: 'diag-test-1', status: 'PROCESSING' },
      },
    })
  }

  await assert.rejects(request.get('/change-results/known'), error => {
    const failure = getRequestError(error, '读取任务失败')
    assert.equal(failure.kind, 'server')
    assert.equal(failure.message, '系统出现故障，请联系开发人员')
    assert.equal(failure.data.status, 'PROCESSING')
    assert.equal(failure.data.trace_id, 'diag-test-1')
    assert.equal(failure.notified, true)
    return true
  })
  assert.deepEqual(state.messages, ['系统出现故障，请联系开发人员'])
})

test('PDF 报告接口以 HTTP 200 返回 HTML 时拒绝交付文件，只由页面提示', async () => {
  const state = globalThis.__authExpiryTest
  state.messages.length = 0
  request.defaults.adapter = async config => ({
    status: 200, headers: {}, config,
    data: new Blob(['<!doctype html><title>Bad Gateway</title>'], { type: 'application/pdf' }),
  })
  const reports = await Promise.allSettled([getChangeReport(9, 'ha')])
  assert.equal(reports[0].status, 'rejected')
  const failure = await getDownloadError(reports[0].reason, '暂时无法打开报告，请重新打开')
  assert.equal(failure.message, '报告暂时打不开，请稍后点“重试”')
  assert.deepEqual(state.messages, [])
})

test('ZIP 下载收到 HTTP 200 的业务错误时保留原因，页面可提供下一步', async () => {
  request.defaults.adapter = async config => ({
    status: 200, headers: {}, config,
    data: new Blob([JSON.stringify({
      code: 409, message: '变化结果文件缺失，请刷新结果后再试',
      data: { error_code: 'ARTIFACT_MISSING', status: 'READY' },
    })], { type: 'application/zip' }),
  })
  const [outcome] = await Promise.allSettled([getChangeHistoryDownloadZip(9)])
  assert.equal(outcome.status, 'rejected')
  const failure = await getDownloadError(outcome.reason, '下载失败')
  assert.equal(failure.message, '变化结果文件缺失，请刷新结果后再试')
  assert.equal(failure.data.status, 'READY')
})

test('ZIP 下载收到空文件时拒绝交付文件', async () => {
  request.defaults.adapter = async config => ({
    status: 200, headers: {}, config, data: new Blob([], { type: 'application/zip' }),
  })
  const [outcome] = await Promise.allSettled([getChangeHistoryDownloadZip(9)])
  assert.equal(outcome.status, 'rejected')
  assert.equal((await getDownloadError(outcome.reason, '下载失败')).message, '这次没有下载成功，请稍后重新下载')
})

for (const [name, load, type, content, message] of [
  ['PDF', () => getChangeReport(9, 'ha'), 'application/pdf', ['%PDF-', pdfFile().slice(0, -9)], '报告暂时打不开，请稍后点“重试”'],
  ['ZIP', () => getChangeHistoryDownloadZip(9), 'application/zip', [zipFile().slice(0, 4), zipFile().slice(0, -12)], '这次没有下载成功，请稍后重新下载'],
  ['PNG', () => renderIdentificationResult('classification', {
    bbox: '0,0,10,10', width: 10, height: 10, srs: 'EPSG:4326', classes: [],
  }), 'image/png', [pngFile.slice(0, 8), pngFile.slice(0, -1)], '地图暂时无法显示，请稍后重新加载'],
]) {
  test(`HTTP 200 返回截断的 ${name} 时拒绝交付文件`, async () => {
    const state = globalThis.__authExpiryTest
    state.messages.length = 0
    for (const bytes of content) {
      request.defaults.adapter = async config => ({
        status: 200, headers: {}, config, data: new Blob([bytes], { type }),
      })
      const [outcome] = await Promise.allSettled([load()])
      assert.equal(outcome.status, 'rejected')
      assert.equal((await getDownloadError(outcome.reason, '文件读取失败')).message, message)
    }
    assert.deepEqual(state.messages, [])
  })
}

test('ZIP 下载遇到确认的内部异常时说明已保存的结果和未下载的文件', async () => {
  let textReads = 0
  class CountedBlob extends Blob {
    text() {
      textReads++
      return super.text()
    }
  }
  request.defaults.adapter = async config => {
    throw new AxiosError('Request failed with status code 500', AxiosError.ERR_BAD_RESPONSE, config, undefined, {
      status: 500, headers: {}, config,
      data: new CountedBlob([JSON.stringify({
        code: 500, message: '系统出现故障，请联系开发人员',
        data: { error_code: 'INTERNAL_ERROR', status: 'SUCCEEDED', trace_id: 'zip-diagnostic' },
      })], { type: 'application/json' }),
    })
  }
  const [outcome] = await Promise.allSettled([getChangeHistoryDownloadZip(9)])
  assert.equal(outcome.status, 'rejected')
  const failure = await getDownloadError(outcome.reason, '下载失败')
  assert.equal(failure.message, '结果已保存，系统暂时无法提供文件下载，请联系开发人员。')
  assert.equal(failure.data.trace_id, 'zip-diagnostic')
  assert.equal(textReads, 1)
})

test('文件接口只展示约定的业务故障说明，保留保存状态，未知错误不透出诊断', async () => {
  const reason = '系统无法将变化结果打包为 ZIP，请联系开发人员'
  for (const [reasonCode, message, expected] of [
    ['CHANGE_ZIP_INTERNAL_ERROR', reason, '结果已保存，' + reason + '。'],
    ['UNKNOWN', '内部数据库地址异常', '结果已保存，系统暂时无法提供文件下载，请联系开发人员。'],
    ['CHANGE_ZIP_INTERNAL_ERROR', '内部路径 /srv/data/jobs', '结果已保存，系统暂时无法提供文件下载，请联系开发人员。'],
  ]) {
    request.defaults.adapter = async config => {
      throw new AxiosError('error', AxiosError.ERR_BAD_RESPONSE, config, undefined, {
        status: 500, headers: {}, config,
        data: new Blob([JSON.stringify({
          code: 500, message,
          data: { error_code: 'INTERNAL_ERROR', reason_code: reasonCode, status: 'SUCCEEDED' },
        })]),
      })
    }
    const [outcome] = await Promise.allSettled([getChangeHistoryDownloadZip(9)])
    assert.equal(outcome.status, 'rejected')
    assert.equal((await getDownloadError(outcome.reason, '下载失败')).message, expected)
  }
})

test('打开分类图收到英文网关页时只返回可执行的中文提示', async () => {
  const state = globalThis.__authExpiryTest
  state.messages.length = 0
  request.defaults.adapter = async config => {
    throw new AxiosError('Request failed with status code 409', AxiosError.ERR_BAD_REQUEST, config, undefined, {
      status: 409, headers: {}, config,
      data: new Blob(['<html><body>409 Conflict</body></html>'], { type: 'text/html' }),
    })
  }
  const query = { bbox: '0,0,10,10', width: 10, height: 10, srs: 'EPSG:4326', classes: [] }
  await assert.rejects(renderIdentificationResult('classification', query), error => {
    const failure = getRequestError(error)
    assert.equal(failure.message, '地图暂时无法显示，请稍后重新加载')
    assert.equal(classificationRenderError(error, '前期分类图', '重试变化前分类'), '前期分类图暂时打不开。请稍后点“重试变化前分类”。')
    assert.equal(failure.notified, false)
    return true
  })
  assert.deepEqual(state.messages, [])
})

test('分类图收到可公开的 409 业务原因时保留后端给出的原因', async () => {
  request.defaults.adapter = async config => {
    throw new AxiosError('Request failed with status code 409', AxiosError.ERR_BAD_REQUEST, config, undefined, {
      status: 409, headers: {}, config,
      data: new Blob([JSON.stringify({
        code: 409, message: '暂时无法打开分类图', data: { error_code: 'ARTIFACT_UNAVAILABLE' },
      })], { type: 'application/json' }),
    })
  }
  const query = { bbox: '0,0,10,10', width: 10, height: 10, srs: 'EPSG:4326', classes: [] }
  await assert.rejects(renderIdentificationResult('classification', query), error => {
    assert.equal(classificationRenderError(error, '前期分类图'), '暂时无法打开分类图。')
    return true
  })
})

test('真实 API 接口交付当前业务使用的文件格式，接受通用二进制类型', async () => {
  const query = { bbox: '0,0,10,10', width: 10, height: 10, srs: 'EPSG:4326', classes: [] }
  const files = [
    [() => getChangeReport(9, 'ha'), pdfFile()],
    [() => getChangeHistoryDownloadZip(9), zipFile()],
    [() => renderIdentificationResult('classification', query), pngFile],
    [() => getChangeHistoryArtifact(9, 'transition.tif'), tiffFile],
    [() => getChangeHistoryArtifact(9, 'legend.json'), new Blob(['{"classes":[],"transitions":[]}'], { type: 'application/json' })],
  ]
  for (const [load, file] of files) {
    const blob = file.slice(0, file.size, 'application/octet-stream')
    request.defaults.adapter = async config => ({ status: 200, headers: {}, config, data: blob })
    const received = await load()
    assert.equal(received.type, file.type)
    assert.deepEqual(await received.arrayBuffer(), await blob.arrayBuffer())
  }
})

test('矢量领取只接受对应成品的同源原生下载路径', async () => {
  let url = '/api/exports/9/download/file/ticket_ABC-01'
  request.defaults.adapter = async config => {
    assert.equal(config.method, 'post')
    assert.equal(config.url, '/exports/9/download')
    assert.equal(config.withCredentials, true)
    assert.equal(config.timeout, 1_800_000)
    return { status: 200, headers: {}, config, data: { data: { url } } }
  }
  assert.equal(await authorizeVectorDownload(9), url)
  for (const invalid of ['/api/exports/10/download/file/ticket', '//other.example/download', '/api/exports/9/download/file/../ticket']) {
    url = invalid
    await assert.rejects(authorizeVectorDownload(9), /暂时无法读取矢量导出状态/)
  }
})

test('ZIP 下载保留长度达到格式上限的合法注释', async () => {
  const file = zipFile('a'.repeat(65535))
  request.defaults.adapter = async config => ({ status: 200, headers: {}, config, data: file })
  assert.equal(await getChangeHistoryDownloadZip(9), file)
})

test('主动取消文件请求没有提示，也不向调用方交付文件', async () => {
  const signal = new AbortController()
  const state = globalThis.__authExpiryTest
  state.messages.length = 0
  request.defaults.adapter = config => new Promise((resolve, reject) => {
    config.signal.addEventListener('abort', () => reject(new CanceledError()))
  })
  const pending = getChangeReport(9, 'ha', signal.signal)
  signal.abort()
  const [outcome] = await Promise.allSettled([pending])
  assert.equal(outcome.status, 'rejected')
  assert.equal(await getDownloadError(outcome.reason, '下载失败'), null)
  assert.deepEqual(state.messages, [])
})

test('HTTP 200 的错误回执拒绝普通静默请求，保留页面需要的字段', async () => {
  const state = globalThis.__authExpiryTest
  state.messages.length = 0
  request.defaults.adapter = async config => ({
    status: 200, headers: {}, config,
    data: {
      code: 422, message: '请输入大于零的分辨率',
      data: { error_code: 'VALIDATION_ERROR', field: 'resolution' },
    },
  })
  await assert.rejects(request.post('/images', {}, { silentError: true }), error => {
    const failure = getRequestError(error)
    assert.equal(failure.message, '请输入大于零的分辨率')
    assert.equal(failure.data.field, 'resolution')
    assert.equal(failure.notified, false)
    return true
  })
  assert.deepEqual(state.messages, [])
})

test('写请求断网时提示先核对连接和原操作结果', async () => {
  request.defaults.adapter = async config => {
    throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config)
  }
  await assert.rejects(request.post('/change-results', {}, { silentError: true }), error => {
    const failure = getRequestError(error)
    assert.equal(failure.kind, 'network')
    assert.equal(failure.message, '网络连接中断，暂时无法确认操作是否成功。网络恢复后请先核对结果，避免重复提交。')
    return true
  })
})

test('写操作收到空响应时提醒先核对结果', async () => {
  request.defaults.adapter = async config => ({ status: 200, headers: {}, config, data: '' })
  await assert.rejects(request.put('/users/updateInfo', {}, { silentError: true }), error => {
    const failure = getRequestError(error)
    assert.equal(failure.kind, 'invalid-response')
    assert.equal(failure.message, '暂时无法确认操作是否成功。请先核对结果，避免重复提交。')
    return true
  })
})

for (const body of ['', '<html><body>Bad Gateway</body></html>']) {
  test(`HTTP 200 的${body ? '网关页' : '空回执'}拒绝普通请求，并保留提示归属`, async () => {
    const state = globalThis.__authExpiryTest
    state.messages.length = 0
    request.defaults.adapter = async config => ({ status: 200, headers: {}, config, data: body })
    await assert.rejects(request.get('/images', { silentError: true }), error => {
      const failure = getRequestError(error)
      assert.equal(failure.message, body ? '暂时查不到结果，请稍后重新查询' : '暂时无法读取结果。如已提交操作，请先核对结果，避免重复提交')
      assert.equal(failure.notified, false)
      return true
    })
    assert.deepEqual(state.messages, [])
  })
}

for (const [status, message, expected] of [
  [403, '没有影像访问权限', '没有影像访问权限'],
  [500, '<html><body>Bad Gateway</body></html>', '暂时查不到结果，请稍后重新查询'],
  [null, 'Network Error', '网络连接失败，请检查网络后重新查询'],
]) {
  test(`影像目录遇到 ${status ?? '网络故障'} 保留真实提示并可重新加载`, async context => {
    const root = await mountCatalog(context, async config => {
      if (status === null) throw new AxiosError(message, 'ERR_NETWORK', config)
      throw new AxiosError('请求失败', undefined, config, undefined, {
        status, data: status === 500 ? message : { detail: message }, headers: {}, config,
      })
    })
    assert.deepEqual([...globalThis.__authExpiryTest.messages], [expected])
    assert.equal(globalThis.__authExpiryTest.redirects, 0)

    request.defaults.adapter = async config => ({
      status: 200, data: { data: { items: [{ id: 7, image_name: '恢复后的影像' }], total: 1 } },
      headers: {}, config,
    })
    await findNode(root, 'el-pagination').onCurrentChange(2)
    await nextTick()
    assert.deepEqual(findNode(root, 'el-table').data, [{ id: 7, image_name: '恢复后的影像' }])
  })
}

test('识别页不再为请求错误追加目录加载失败提示', async () => {
  const source = await readFile(
    new URL('../../src/views/identification/detection/index.vue', import.meta.url),
    'utf8',
  )

  assert.doesNotMatch(source, /获取影像或模型列表失败/)
})
