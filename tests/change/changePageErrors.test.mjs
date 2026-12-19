/* eslint vue/one-component-per-file: "off" -- Component integration test with local UI stubs. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import axios, { AxiosError, CanceledError } from 'axios'
import { createPinia } from 'pinia'
import { defineComponent, h, KeepAlive, nextTick, reactive, shallowRef } from 'vue'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'

const runtime = { messages: [], selectors: [], requests: [], user: reactive({ userInfo: { id: 7 } }) }
globalThis.__changePageErrors = runtime
const originalAdapter = axios.defaults.adapter
axios.defaults.adapter = async config => {
  const { method, url } = config
  const payload = config.data === undefined ? undefined : JSON.parse(config.data)
  let data
  let status = 200
  try {
    if (url === '/change-results/history/181/vector' && method === 'get') {
      data = await runtime.vector(config)
    } else {
      runtime.requests.push({ method: method.toUpperCase(), url, payload, config })
      if (method === 'post' && url === '/change-results') {
        status = 202
        data = await runtime.create(payload)
      } else if (method === 'post' && /^\/change-results\/[0-9a-f-]+\/retry$/.test(url)) {
        status = 202
        data = await runtime.retry(url, payload)
      } else if (method === 'get' && /^\/change-results\/[0-9a-f-]+$/.test(url)) {
        data = await runtime.query(url)
      } else {
        throw new Error(`Unexpected ${method}: ${url}`)
      }
    }
  } catch (error) {
    if (axios.isAxiosError(error)) error.config = config
    throw error
  }
  return { data: config.responseType === 'blob' ? data : { code: status, message: '请求成功', data }, status, headers: {}, config }
}
const server = await createTestServer({
  ssr: { noExternal: ['element-plus', 'vue-router'] },
  server: { hmr: false },
  plugins: [{
    name: 'change-page-errors', enforce: 'pre',
    resolveId(id) {
      if (id === 'element-plus' || id === 'vue-router') return `\0change-test:${id}`
      if (id === '@/router' || id.replaceAll('\\', '/').endsWith('/src/router')) return '\0change-test:router'
    },
    load(id) {
      if (id === '\0change-test:element-plus') return `export const ElMessage = {
        error(message) { globalThis.__changePageErrors.messages.push(message) }
      }`
      if (id === '\0change-test:vue-router') return 'export const useRouter = () => ({ push() {} })'
      if (id === '\0change-test:router') return 'export default { replace: async () => {} }'
      if (id.endsWith('/stores/users.ts')) return 'export const useUsersStore = () => globalThis.__changePageErrors.user'
      if (id.endsWith('/api/model/catalog.ts')) return `export const getModelList = async ({ page, pageSize }) => ({
        items: [{ id: 10, model_name: '地物模型', model_type: 'land-cover', business_capabilities: ['land-cover'],
          production_version_id: 1, version: { id: 1, status: 'AVAILABLE', version: 'v1' } }],
        total: 1, page, pageSize, can_manage: false
      })`
      if (id.endsWith('/api/identification/results.ts')) return 'export const calculateIdentificationResultAreas = async () => { throw new Error("unexpected area request") }'
      if (id.endsWith('/ImageSelectionTable.vue')) return `import { defineComponent, h } from 'vue';
        export default defineComponent({ emits: ['select'], setup(_, { emit }) {
          globalThis.__changePageErrors.selectors.push(image => emit('select', image))
          return () => h('div')
        } })`
      if (['/ChangeReportPreview.vue', '/ChangeResultVisualization.vue'].some(name => id.endsWith(name))) {
        return 'export default { render() { return null } }'
      }
      if (id.endsWith('.vue')) return compileTestComponent(id, 'change-page-errors')
    },
  }],
})
const { default: Page } = await server.ssrLoadModule('/src/views/change/classification/index.vue')
function nodes(node) {
  return [node, ...(node.children || []).flatMap(nodes)]
}
async function flush() {
  await setImmediate()
  await nextTick()
}
async function mount(create, { query, retry, cached = false } = {}) {
  runtime.messages.length = 0
  runtime.selectors.length = 0
  runtime.requests.length = 0
  runtime.user.userInfo = { id: 7 }
  runtime.user.token = 'test-token'
  runtime.create = create
  runtime.query = query
  runtime.retry = retry
  const root = { children: [] }
  const active = shallowRef(true)
  const CachedParent = { render: () => h(Page) }
  const app = renderer.createApp(cached ? {
    render: () => h(KeepAlive, null, { default: () => active.value ? h(CachedParent) : null }),
  } : Page)
  app.use(createPinia())
  for (const name of ['el-button', 'el-select', 'el-option', 'el-tag']) {
    app.component(name, defineComponent({ setup(_, { attrs, slots }) {
      return () => h(name, attrs, slots.default ? slots.default() : [])
    } }))
  }
  app.directive('loading', {
    mounted(node, binding) { node.loading = binding.value },
    updated(node, binding) { node.loading = binding.value },
  })
  app.mount(root)
  await flush()
  const selects = nodes(root).filter(node => node.tag === 'el-select')
  selects[0]['onUpdate:modelValue'](10)
  await flush()
  runtime.selectors[0]({ id: 1, image_name: '变化前', capture_date: '2026-09-10' })
  runtime.selectors[1]({ id: 2, image_name: '变化后', capture_date: '2026-09-10' })
  await flush()
  const detectButton = () => {
    const matrix = nodes(root).find(node => node.class === 'matrix-panel')
    return nodes(matrix).find(node => node.tag === 'el-button' && node.type === 'primary')
  }
  return {
    app, root, detectButton,
    async setActive(value) {
      active.value = value
      await flush()
    },
    async detect() {
      const button = detectButton()
      assert.equal(button.disabled, false)
      button.onClick()
      await flush()
    },
    async setUnit(unit) {
      selects[1]['onUpdate:modelValue'](unit)
      await flush()
    },
  }
}
const reason = '第一阶段暂不支持新建变化检测任务'
function unavailable() {
  return {
    isAxiosError: true,
    message: 'Request failed with status code 503',
    response: { status: 503, data: { message: reason, data: { error_code: 'CHANGE_DETECTION_DISABLED' } } },
  }
}
test.after(async () => {
  delete globalThis.__changePageErrors
  axios.defaults.adapter = originalAdapter
  await server.close()
})

test('分类对比显示模型生产版本，同日的不同影像可按模型 ID 提交', async () => {
  const submitted = []
  const context = await mount(async payload => {
    submitted.push(payload)
    throw unavailable()
  })
  try {
    const modelSelect = nodes(context.root).find(node => node.tag === 'el-select' && node.placeholder === '请选择模型')
    const options = nodes(modelSelect).filter(node => node.tag === 'el-option')
    assert.deepEqual(options.map(node => [node.label, node.value]), [['地物模型 · v1', 10]])

    runtime.selectors[1]({ id: 1, image_name: '变化前', capture_date: '2026-09-10' })
    await flush()
    assert.equal(context.detectButton().disabled, true)
    assert.ok(nodes(context.root).some(node => typeof node.text === 'string'
      && node.text.trim() === '两期影像不能选择同一条记录，请重新选择。'))
    assert.deepEqual(submitted, [])

    runtime.selectors[1]({ id: 2, image_name: '变化后', capture_date: '2026-09-10' })
    await flush()
    await context.detect()
    assert.deepEqual(submitted.map(payload => [payload.before_image_id, payload.after_image_id, payload.model_id]), [[1, 2, 10]])
  } finally { context.app.unmount() }
})

function completedChange(payload, swappedArea) {
  const classes = ['耕地', '林地', '草地', '水域', '建设用地', '未利用地'].map((name, id) => ({ id, name }))
  const snapshot = period => ({
    status: 'SUCCEEDED', result_id: period, identity_sha256: `${period}-identity`,
    area_status: 'SUCCEEDED', class_area_m2: [10000, 10000, 10000, 10000, 10000, 10000],
  })
  const before = snapshot('before')
  const after = snapshot('after')
  return {
    status: 'SUCCEEDED', request_id: payload.request_id, result_id: 181,
    inputs: payload, periods: { before, after }, before, after, classes,
    calculated_at: '2026-09-10T00:00:05Z', common_valid_area_m2: 60000,
    matrix_m2: [
      [10000 - swappedArea, swappedArea, 0, 0, 0, 0],
      [swappedArea, 10000 - swappedArea, 0, 0, 0, 0],
      [0, 0, 10000, 0, 0, 0],
      [0, 0, 0, 10000, 0, 0],
      [0, 0, 0, 0, 10000, 0],
      [0, 0, 0, 0, 0, 10000],
    ],
  }
}

test('分类矩阵全为对角项时提示零变化并展示成功结果，等面积空间互换时没有零变化提示', async () => {
  const message = '检测完成，未发现变化（0 个图斑）'
  for (const [swappedArea, expectsMessage] of [[0, true], [5000, false]]) {
    const context = await mount(async payload => completedChange(payload, swappedArea))
    try {
      await context.detect()
      const rendered = nodes(context.root)
      assert.equal(rendered.some(node => typeof node.text === 'string' && node.text.trim() === message), expectsMessage)
      assert.ok(rendered.some(node => node.tag === 'table'))
      assert.ok(rendered.some(node => node.class === 'report-card'))
      assert.deepEqual(runtime.messages, [])
    } finally { context.app.unmount() }
  }
})

test('分类对比完成后可从结果页选择和下载两种矢量格式', async () => {
  const context = await mount(async payload => completedChange(payload, 5000))
  const formats = []
  runtime.vector = async config => {
    assert.equal(config.responseType, 'blob')
    assert.equal(config.timeout, 1_800_000)
    formats.push(config.params.format)
    return new Blob(['saved vector'])
  }
  const downloads = []
  globalThis.document = { createElement: () => ({ click() { downloads.push(this.download) } }) }
  try {
    assert.ok(!nodes(context.root).some(node => node['aria-label'] === '矢量格式'))
    await context.detect()
    const select = nodes(context.root).find(node => node['aria-label'] === '矢量格式')
    assert.ok(select, '成功结果应提供矢量格式选择')
    assert.deepEqual(nodes(select).filter(node => node.tag === 'option').map(node => node.text.trim()),
      ['GeoPackage', 'Shapefile ZIP'])
    const button = nodes(context.root).find(node => node.tag === 'button' && node.text.trim() === '导出矢量')
    assert.ok(button)
    button.onClick()
    await flush()
    select.onChange({ target: { value: 'shp' } })
    button.onClick()
    await flush()
    assert.deepEqual(formats, ['gpkg', 'shp'])
    assert.deepEqual(downloads, ['classification-change-181.gpkg', 'classification-change-181.zip'])
  } finally {
    delete globalThis.document
    context.app.unmount()
  }
})

test('矢量导出超时显示中文提示并允许重试', async () => {
  const context = await mount(async payload => completedChange(payload, 5000))
  runtime.vector = async () => {
    throw Object.assign(new Error('timeout of 1800000ms exceeded'), { isAxiosError: true, code: 'ECONNABORTED' })
  }
  try {
    await context.detect()
    const button = nodes(context.root).find(node => node.tag === 'button' && node.text.trim() === '导出矢量')
    await button.onClick()
    await flush()
    assert.match(nodes(context.root).find(node => node.role === 'alert').text, /矢量导出超时.*稍后重试/)
    assert.equal(button.disabled, false)
  } finally { context.app.unmount() }
})

const unavailableHint = '服务暂时不可用，请稍后重试'
const upstreamDetail = 'Upstream failed: /srv/private/result.tif'
const publicReason = '矢量导出服务暂时暂停，请稍后重试'

for (const [name, status, body, contentType, expected] of [
  ['HTML 代理错误', 502, `<html>${upstreamDetail}</html>`, 'text/html', unavailableHint],
  ['JSON 代理错误', 502, JSON.stringify({ message: upstreamDetail }),
    'application/json', unavailableHint],
  ['响应码与请求状态不符', 502, JSON.stringify({ code: 500, message: upstreamDetail }),
    'application/json', unavailableHint],
  ['后端公开原因', 503, JSON.stringify({ code: 503, message: publicReason, data: null }),
    'application/json', publicReason],
]) {
  test(`矢量导出只在操作旁显示可公开的提示（${name}）`, async () => {
    const context = await mount(async payload => completedChange(payload, 5000))
    runtime.vector = async config => {
      throw new AxiosError(upstreamDetail, undefined, config, undefined, {
        status, headers: {}, config, data: new Blob([body], { type: contentType }),
      })
    }
    try {
      await context.detect()
      const button = nodes(context.root).find(node =>
        node.tag === 'button' && node.text.trim() === '导出矢量')
      await button.onClick()
      await flush()
      const alerts = nodes(context.root).filter(node => node.role === 'alert')
        .map(node => node.text)
      assert.deepEqual(alerts, [expected])
      assert.deepEqual(runtime.messages, [])
      assert.equal(button.disabled, false)
    } finally { context.app.unmount() }
  })
}

test('矢量导出断网时提供重试提示，主动取消时保持安静', async () => {
  const context = await mount(async payload => completedChange(payload, 5000))
  try {
    await context.detect()
    const button = nodes(context.root).find(node =>
      node.tag === 'button' && node.text.trim() === '导出矢量')
    const alerts = () => nodes(context.root).filter(node => node.role === 'alert')
      .map(node => node.text)
    runtime.vector = async () => { throw new AxiosError('Network Error', AxiosError.ERR_NETWORK) }
    await button.onClick()
    await flush()
    assert.deepEqual(alerts(), ['网络连接失败，请检查网络后重试'])

    runtime.vector = async () => { throw new CanceledError() }
    await button.onClick()
    await flush()
    assert.deepEqual(alerts(), [])
    assert.deepEqual(runtime.messages, [])
    assert.equal(button.disabled, false)
  } finally { context.app.unmount() }
})

test('开始检测收到 503 后弹出服务端原因，同时保留面板中的错误信息', async () => {
  const context = await mount(async () => { throw unavailable() })
  try {
    await context.detect()
    assert.ok(nodes(context.root).some(node => node.text === reason))
    assert.deepEqual(runtime.messages, [reason])
    const cards = nodes(context.root).filter(node => node.class === 'status-card')
    assert.equal(cards.length, 2)
    for (const card of cards) {
      assert.equal(card.loading, false, '任务已失败，两期面积面板都必须停止加载')
      assert.ok(nodes(card).some(node => node.text === reason))
    }
    const periodPanels = nodes(context.root).filter(node => node.class === 'period-panel')
    for (const panel of periodPanels) {
      assert.equal(nodes(panel).find(node => node.tag === 'el-button').disabled, true)
    }
    await context.setUnit('m2')
    assert.deepEqual(runtime.messages, [reason], '切换单位不重复弹出同一次失败')
    await context.detect()
    assert.deepEqual(runtime.messages, [reason, reason], '再次提交失败仍须提示')
  } finally { context.app.unmount() }
})

test('提交超时立即按原编号确认，404 后用户可以继续查询同一个任务', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const confirmation = Promise.withResolvers()
  let submitted
  const context = await mount(async payload => {
    submitted = payload
    throw { isAxiosError: true, code: 'ECONNABORTED', message: 'timeout' }
  }, { query: () => confirmation.promise })
  try {
    await context.detect()
    const requestUrl = `/change-results/${submitted.request_id}`
    const requests = () => runtime.requests.map(({ method, url }) => [method, url])
    const status = () => nodes(context.root).find(node => node.class === 'matrix-status')
    const text = root => nodes(root).map(node => node.text || '').join(' ')
    assert.equal(runtime.requests[0].config.timeout, 15_000)
    assert.deepEqual(requests(), [['POST', '/change-results'], ['GET', requestUrl]])
    assert.match(text(status()), /提交超时.*受理状态未确认/)
    assert.equal(status().loading, false, '查询提示须可见')
    assert.equal(context.detectButton().disabled, true)

    confirmation.reject({ isAxiosError: true, response: { status: 404 } })
    await flush()
    assert.match(text(status()), /暂未查到任务.*仍未确认/)
    assert.match(text(status()), /旧任务可能仍在运行/)
    assert.equal(status().loading, false)
    const periods = nodes(context.root).filter(node => node.class === 'status-card')
    assert.deepEqual(periods.map(card => card.loading), [false, false])
    assert.equal(context.detectButton().disabled, false)
    assert.match(text(context.detectButton()), /重新提交/)
    assert.deepEqual(runtime.messages, [])

    runtime.selectors[1]({ id: 2, image_name: '变化后', capture_date: '2026-09-10' })
    await flush()
    assert.match(text(status()), /暂未查到任务.*仍未确认/)
    const modelSelect = nodes(context.root).find(node => node.tag === 'el-select' && node.placeholder === '请选择模型')
    modelSelect['onUpdate:modelValue'](10)
    await flush()
    assert.match(text(status()), /暂未查到任务.*仍未确认/)
    assert.match(text(context.detectButton()), /重新提交/)

    t.mock.timers.tick(60_000)
    await flush()
    assert.deepEqual(requests(), [['POST', '/change-results'], ['GET', requestUrl]])

    runtime.query = async () => completedChange(submitted, 5000)
    const continueButton = nodes(context.root).find(node => node.tag === 'el-button' && text(node).trim() === '继续查询')
    continueButton.onClick()
    await flush()
    assert.deepEqual(requests(), [['POST', '/change-results'], ['GET', requestUrl], ['GET', requestUrl]])
    assert.ok(nodes(context.root).some(node => node.tag === 'table'))
  } finally { context.app.unmount() }
})

test('暂停后用户可主动重新提交，使用新编号和原输入', async () => {
  const context = await mount(async () => {
    throw { isAxiosError: true, response: { status: 504 } }
  }, { query: async () => { throw { isAxiosError: true, code: 'ECONNABORTED', message: 'timeout' } } })
  try {
    await context.detect()
    const [{ payload: first }, confirmation] = runtime.requests
    assert.equal(confirmation.url, `/change-results/${first.request_id}`)
    assert.match(nodes(context.root).map(node => node.text || '').join(' '), /查询超时/)
    runtime.create = async payload => completedChange(payload, 5000)
    await context.detect()
    const { request_id: secondId, ...secondInputs } = runtime.requests[2].payload
    assert.notEqual(secondId, first.request_id)
    assert.equal(runtime.requests.length, 3)
    assert.deepEqual(secondInputs, { before_image_id: 1, after_image_id: 2, model_id: 10 })
    assert.equal(runtime.requests[2].url, '/change-results')
    assert.ok(nodes(context.root).some(node => node.tag === 'table'))
  } finally { context.app.unmount() }
})

test('换图后忽略旧请求的迟到失败，不弹出过期提示', async () => {
  const pending = Promise.withResolvers()
  const context = await mount(() => pending.promise)
  try {
    await context.detect()
    runtime.selectors[1]({ id: 3, image_name: '新的变化后' })
    await flush()
    assert.deepEqual(nodes(context.root).filter(node => node.class === 'status-card').map(card => card.loading), [false, false])
    const periodPanels = nodes(context.root).filter(node => node.class === 'period-panel')
    assert.deepEqual(periodPanels.map(panel => nodes(panel).find(node => node.tag === 'el-button').disabled), [true, true])
    pending.reject(unavailable())
    await flush()
    assert.deepEqual(runtime.messages, [])
    assert.equal(nodes(context.root).some(node => node.text === reason), false)
  } finally { context.app.unmount() }
})

test('换账号立即清空原选择，丢弃旧账号迟到的成功结果', async () => {
  const pending = Promise.withResolvers()
  const context = await mount(payload => pending.promise.then(() => completedChange(payload, 5000)))
  try {
    await context.detect()
    runtime.user.userInfo = { id: 8 }
    await flush()
    assert.equal(context.detectButton().disabled, true)
    assert.equal(nodes(context.root).filter(node => node.text === '尚未选择影像').length, 2)
    pending.resolve()
    await flush()
    assert.equal(nodes(context.root).some(node => node.class === 'report-card'), false)
    assert.deepEqual(runtime.requests.map(({ method }) => method), ['POST'])
    assert.deepEqual(runtime.messages, [])
  } finally { context.app.unmount() }
})

test('202 重放失败任务显示服务端逐期错误，重试使用原任务端点和新编号', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let submitted
  const context = await mount(async payload => {
    submitted = payload
    return {
      ...completedChange(payload, 5000),
      status: 'FAILED', phase: 'FAILED',
      error_message: '识别执行失败',
      error_code: 'IDENTIFICATION_EXECUTION_FAILED',
      error_data: { retryable: true, periods: { after: { status: 'FAILED', reason: '模型推理失败' } } },
    }
  }, {
    retry: async (_url, payload) => completedChange({ ...submitted, ...payload }, 5000),
  })
  try {
    await context.detect()
    assert.deepEqual(runtime.messages, ['识别执行失败'])
    const pageText = nodes(context.root).map(node => node.text || '').join(' ')
    assert.match(pageText, /变化后：模型推理失败/)
    assert.match(pageText, /重试任务/)
    t.mock.timers.tick(60_000)
    await flush()
    assert.deepEqual(runtime.requests.map(({ method }) => method), ['POST'])

    runtime.selectors[0]({ id: 1, image_name: '变化前', capture_date: '2026-09-10' })
    await flush()
    await context.detect()
    assert.deepEqual(runtime.requests.map(({ method, url }) => [method, url]), [
      ['POST', '/change-results'], ['POST', `/change-results/${submitted.request_id}/retry`],
    ])
    assert.deepEqual(Object.keys(runtime.requests[1].payload), ['request_id'])
    assert.notEqual(runtime.requests[1].payload.request_id, submitted.request_id)
    assert.ok(nodes(context.root).some(node => node.tag === 'table'))
  } finally { context.app.unmount() }
})

test('离开缓存页面时停止查询，返回后恢复运行中的原任务', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const storage = new Map()
  globalThis.sessionStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => { storage.set(key, value) },
    removeItem: key => { storage.delete(key) },
  }
  let submitted
  const context = await mount(async payload => {
    submitted = payload
    return { ...completedChange(payload, 5000), status: 'PROCESSING', phase: 'PREPARING' }
  }, { cached: true, query: async () => completedChange(submitted, 5000) })
  try {
    await context.detect()
    await context.setActive(false)
    t.mock.timers.tick(60_000)
    await flush()
    assert.deepEqual(runtime.requests.map(({ method }) => method), ['POST'])
    await context.setActive(true)
    assert.deepEqual(runtime.requests.map(({ method }) => method), ['POST'])
    t.mock.timers.tick(2000)
    await flush()
    assert.deepEqual(runtime.requests.map(({ method, url }) => [method, url]), [
      ['POST', '/change-results'], ['GET', `/change-results/${submitted.request_id}`],
    ])
    assert.ok(nodes(context.root).some(node => node.class === 'report-card'))

    await context.setActive(false)
    await context.setActive(true)
    assert.ok(nodes(context.root).some(node => node.class === 'report-card'))
    assert.equal(runtime.requests.length, 2)
  } finally {
    context.app.unmount()
    delete globalThis.sessionStorage
  }
})
