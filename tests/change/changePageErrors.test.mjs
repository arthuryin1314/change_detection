/* eslint vue/one-component-per-file: "off" -- Component integration test with local UI stubs. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import axios, { AxiosError, CanceledError } from 'axios'
import { createPinia } from 'pinia'
import { defineComponent, h, KeepAlive, nextTick, reactive, shallowRef } from 'vue'
import { installTestStorage } from '../support/webStorage.mjs'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'

const runtime = { messages: [], selectors: [], requests: [], user: reactive({ userInfo: { id: 7 }, isBrowserSessionCurrent: () => true }) }
test.beforeEach(context => {
  installTestStorage(context)
  installTestStorage(context, 'sessionStorage')
  runtime.vectorLookup = () => null
  runtime.vectorAuthorize = () => assert.fail('不应领取矢量')
})
globalThis.__changePageErrors = runtime
const originalAdapter = axios.defaults.adapter
axios.defaults.adapter = async config => {
  const { method, url } = config
  const payload = config.data === undefined ? undefined : JSON.parse(config.data)
  let data
  let status = 200
  try {
    if (url === '/exports/vector' && method === 'get') {
      data = await runtime.vectorLookup(config.params)
    } else if (method === 'post' && /^\/exports\/\d+\/download$/.test(url)) {
      data = await runtime.vectorAuthorize(config)
    } else {
      runtime.requests.push({ method: method.toUpperCase(), url, payload, config })
      if (method === 'post' && url === '/change-results') {
        status = 202
        data = await runtime.create(payload)
      } else if (method === 'post' && /^\/change-results\/[0-9a-f-]+\/retry$/.test(url)) {
        status = 202
        data = await runtime.retry(url, payload)
      } else if (method === 'post' && /^\/change-results\/history\/\d+\/mapping\/(stop|regenerate)$/.test(url)) {
        data = await runtime.mapping(url, payload)
      } else if (method === 'get' && /^\/change-results\/[0-9a-f-]+$/.test(url)) {
        data = await runtime.query(url)
        if (data.status === 'PROCESSING') status = 202
      } else if (method === 'get' && /^\/images\/\d+$/.test(url)) {
        data = await runtime.image(Number(url.split('/').at(-1)))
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
      if (id === '\0change-test:vue-router') return `export const useRouter = () => ({ push() {} });
        export const useRoute = () => ({ name: 'Change', query: {} })`
      if (id === '\0change-test:router') return 'export default { replace: async () => {} }'
      if (id.endsWith('/stores/users.ts')) return 'export const useUsersStore = () => globalThis.__changePageErrors.user'
      if (id.endsWith('/api/model/catalog.ts')) return `export const getModelList = async ({ page, pageSize }) => ({
        items: [{ id: 10, model_name: '地物模型', model_type: 'land-cover', availability: 'AVAILABLE', business_capabilities: ['land-cover'],
          production_version_id: 1, version: { id: 1, status: 'AVAILABLE', version: 'v1', input_description: 'RGB', input_bands: [1, 2, 3] } }],
        total: 1, page, pageSize, can_manage: false
      })`
      if (id.endsWith('/api/identification/results.ts')) return 'export const calculateIdentificationResultAreas = async () => { throw new Error("unexpected area request") }'
      if (id.endsWith('/ImageSelectionTable.vue')) return `import { defineComponent, h } from 'vue';
        export default defineComponent({ emits: ['select'], setup(_, { emit }) {
          globalThis.__changePageErrors.selectors.push(image => emit('select', image))
          return () => h('div')
        } })`
      if (id.endsWith('/ChangeResultVisualization.vue')) {
        return 'export default { render() { return null } }'
      }
      if (id.endsWith('.vue')) return compileTestComponent(id, 'change-page-errors')
    },
  }],
})
const { default: Page } = await server.ssrLoadModule('/src/views/change/classification/index.vue')
const { usePreferencesStore } = await server.ssrLoadModule('/src/stores/preferences.ts')
function nodes(node) {
  return [node, ...(node.children || []).flatMap(nodes)]
}
async function flush() {
  await setImmediate()
  await nextTick()
}
async function mount(create, { query, retry, mapping, cached = false, selectInputs = true } = {}) {
  runtime.messages.length = 0
  runtime.selectors.length = 0
  runtime.requests.length = 0
  runtime.user.userInfo = { id: 7 }
  runtime.user.token = 'test-token'
  runtime.create = create
  runtime.query = query
  runtime.retry = retry
  runtime.mapping = mapping
  const root = { children: [] }
  const active = shallowRef(true)
  const CachedParent = { render: () => h(Page) }
  const app = renderer.createApp(cached ? {
    render: () => h(KeepAlive, null, { default: () => active.value ? h(CachedParent) : null }),
  } : Page)
  const pinia = createPinia()
  app.use(pinia)
  app.component('ElSteps', defineComponent({ setup(_, { attrs, slots }) {
    return () => h('ol', attrs, slots.default())
  } }))
  app.component('ElStep', defineComponent({ setup(_, { attrs }) {
    return () => h('li', attrs, attrs.title)
  } }))
  for (const name of ['el-button', 'el-select', 'el-option', 'el-tag', 'el-dialog', 'RouterLink']) {
    app.component(name, defineComponent({ setup(_, { attrs, slots }) {
      return () => h(name, attrs, [...(slots.default?.() ?? []), ...(slots.footer?.() ?? [])])
    } }))
  }
  app.directive('loading', {
    mounted(node, binding) { node.loading = binding.value },
    updated(node, binding) { node.loading = binding.value },
  })
  app.mount(root)
  await flush()
  const selects = nodes(root).filter(node => node.tag === 'el-select')
  if (selectInputs) {
    selects[0]['onUpdate:modelValue'](10)
    await flush()
    runtime.selectors[0]({ id: 1, content_version: 'a'.repeat(32), image_name: '变化前', capture_date: '2026-09-10' })
    runtime.selectors[1]({ id: 2, content_version: 'b'.repeat(32), image_name: '变化后', capture_date: '2026-09-10' })
    await flush()
  }
  const detectButton = () => {
    const matrix = nodes(root).find(node => node.class === 'matrix-panel')
    return nodes(matrix).find(node => node.tag === 'el-button' && node.type === 'primary')
  }
  return {
    app, root, detectButton, preferences: usePreferencesStore(pinia),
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
    async retryChange() {
      const button = nodes(root).find(node => node.id === 'classification-retry')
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

    runtime.selectors[1]({ id: 1, content_version: 'a'.repeat(32), image_name: '变化前', capture_date: '2026-09-10' })
    await flush()
    assert.equal(context.detectButton().disabled, true)
    assert.ok(nodes(context.root).some(node => typeof node.text === 'string'
      && node.text.trim() === '两期影像不能选择同一条记录，请重新选择。'))
    assert.deepEqual(submitted, [])

    runtime.selectors[1]({ id: 2, content_version: 'b'.repeat(32), image_name: '变化后', capture_date: '2026-09-10' })
    await flush()
    await context.detect()
    assert.deepEqual(submitted.map(payload => [payload.before_image_id, payload.after_image_id, payload.model_id]), [[1, 2, 10]])
  } finally { context.app.unmount() }
})

test('实际模型版本回执异常时只查询原编号，查询成功后显示实际版本', async () => {
  let submitted
  const model = { id: 10, name: '地物模型', version_id: 2, version: 'v2', status: 'CURRENT' }
  const context = await mount(async payload => {
    submitted = payload
    return { ...completedChange(payload, 5000), model: { ...model, version_id: '2' } }
  }, {
    query: async () => ({
      ...completedChange(submitted, 5000),
      model,
    }),
  })
  try {
    await context.detect()
    assert.deepEqual(runtime.requests.map(({ method, url }) => [method, url]), [
      ['POST', '/change-results'], ['GET', `/change-results/${submitted.request_id}`],
    ])
    const text = nodes(context.root).map(node => node.text || '').join(' ')
    assert.match(text, /实际受理模型 地物模型 · v2/)
    assert.match(text, /选择时版本为 v1/)
  } finally { context.app.unmount() }
})

test('目录未带内容版本时等单图核对，过期核对不覆盖重新选择的同编号影像', async () => {
  const pending = Promise.withResolvers()
  runtime.image = () => pending.promise
  const context = await mount(async payload => completedChange(payload, 5000))
  try {
    runtime.selectors[1]({ id: 2, image_name: '旧目录记录', content_version: null })
    await flush()
    assert.equal(context.detectButton().disabled, true)
    runtime.selectors[1]({ id: 2, image_name: '刚重新选择的记录', content_version: 'b'.repeat(32) })
    pending.resolve({ id: 2, image_name: '旧目录记录', content_version: 'a'.repeat(32) })
    await flush()
    await context.detect()
    assert.equal(runtime.requests.at(-1).payload.after_image_content_version, 'b'.repeat(32))
    assert.deepEqual(runtime.requests.map(({ method, url }) => [method, url]), [
      ['GET', '/images/2'], ['POST', '/change-results'],
    ])
  } finally { context.app.unmount() }
})

function completedChange(payload, swappedArea) {
  const classes = ['耕地', '林地', '草地', '水域', '建设用地', '未利用地'].map((name, id) => ({ id, name }))
  const snapshot = (period, imageId) => ({
    status: 'SUCCEEDED', result_id: period, identity_sha256: `${period}-identity`,
    source_image_id: imageId,
    area_status: 'SUCCEEDED', class_area_m2: [10000, 10000, 10000, 10000, 10000, 10000],
  })
  const before = snapshot('before', payload.before_image_id)
  const after = snapshot('after', payload.after_image_id)
  return {
    status: 'SUCCEEDED', request_id: payload.request_id, result_id: 181,
    inputs: payload, periods: { before: { ...before }, after: { ...after } }, before, after, classes,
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

test('对比按员工的前后选择显示各期影像编号和提交时的资料，即使拍摄日期逆序', async () => {
  const context = await mount(async payload => {
    const result = completedChange(payload, 5000)
    const model = { id: 10, name: '提交时的模型', version: '1.4' }
    result.before.source = { image: { id: 2, name: '提交时乙登记', capture_date: '2026-09-10' }, model }
    result.after.source = { image: { id: 1, name: '提交时甲登记', capture_date: '2025-01-02' }, model }
    return result
  })
  try {
    runtime.selectors[0]({ id: 2, content_version: 'b'.repeat(32), image_name: '乙登记', capture_date: '2026-09-10' })
    runtime.selectors[1]({ id: 1, content_version: 'a'.repeat(32), image_name: '甲登记', capture_date: '2025-01-02' })
    await flush()
    const [before, after] = nodes(context.root).filter(node => node.class === 'period-panel')
    const text = node => nodes(node).map(child => child.text || '').join(' ')
    assert.match(text(before), /变化前.*乙登记.*影像编号：2.*2026-09-10/s)
    assert.match(text(after), /变化后.*甲登记.*影像编号：1.*2025-01-02/s)

    await context.detect()
    assert.deepEqual(runtime.requests.map(({ payload }) => [payload.before_image_id, payload.after_image_id]), [[2, 1]])
    assert.match(text(before), /提交时乙登记.*影像编号：2.*2026-09-10.*提交时的模型.*1\.4/s)
    assert.match(text(after), /提交时甲登记.*影像编号：1.*2025-01-02.*提交时的模型.*1\.4/s)
    assert.match(text(context.root), /提交时乙登记 → 提交时甲登记/)
  } finally { context.app.unmount() }
})

test('重新查询对比期次时保留已知面积，文件异常不会触发写入', async () => {
  let submitted
  let status = 'UNREADABLE'
  const context = await mount(async payload => {
    submitted = payload
    return completedChange(payload, 5000)
  }, {
    query: async () => {
      const result = completedChange(submitted, 5000)
      result.before.area_status = 'NOT_COMPUTED'
      result.before.class_area_m2 = null
      result.before.artifact_check = { status, missing: status === 'MISSING' ? ['classes.tif'] : [] }
      return result
    },
  })
  try {
    await context.detect()
    const [before, after] = nodes(context.root).filter(node => node.class === 'period-panel')
    const text = node => nodes(node).map(child => child.text || '').join(' ')
    const recheck = () => nodes(before).find(node => node.tag === 'el-button' && text(node).trim() === '重新查询')
    recheck().onClick()
    await flush()
    assert.match(text(before), /暂时无法读取.*核对文件状态/s)
    assert.match(text(before), /耕地\s+1\s+公顷/)
    assert.match(text(after), /耕地\s+1\s+公顷/)
    assert.doesNotMatch(text(before), /重试面积统计|已确认缺失/)

    status = 'MISSING'
    recheck().onClick()
    await flush()
    assert.match(text(before), /已确认缺失分类栅格.*重新检测/s)
    assert.match(text(before), /耕地\s+1\s+公顷/)
    assert.deepEqual(runtime.requests.map(request => request.method), ['POST', 'GET', 'GET'])
  } finally { context.app.unmount() }
})

test('切换账号后，迟到的已完成期次核对不会显示旧影像、缺件或面积', async () => {
  let submitted
  const oldQuery = Promise.withResolvers()
  const context = await mount(async payload => {
    submitted = payload
    return completedChange(payload, 5000)
  }, { query: () => oldQuery.promise })
  try {
    await context.detect()
    const label = node => nodes(node).map(child => child.text || '').join(' ').trim()
    const recheck = nodes(context.root).find(node => node.tag === 'el-button' && label(node) === '重新查询')
    assert.ok(recheck)
    recheck.onClick()
    await flush()
    assert.equal(runtime.requests.at(-1).method, 'GET')
    runtime.user.userInfo = { id: 8 }
    await flush()
    const result = completedChange(submitted, 5000)
    result.before.artifact_check = { status: 'MISSING', missing: ['classes.tif'] }
    oldQuery.resolve(result)
    await flush()
    const text = label(context.root)
    assert.match(text, /尚未选择影像/)
    assert.doesNotMatch(text, /影像编号：1|已确认缺失|耕地\s+1\s+公顷/)
  } finally { context.app.unmount() }
})

test('对比任务失败后仍显示已完成期次的影像资料和已知面积', async () => {
  const context = await mount(async payload => {
    const finished = completedChange(payload, 5000)
    throw new AxiosError('检测失败', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 422,
      data: { code: 422, message: '后期识别失败', data: {
        request_id: payload.request_id, status: 'FAILED', phase: 'FAILED',
        error_code: 'IDENTIFICATION_EXECUTION_FAILED', retryable: true,
        periods: {
          before: {
            ...finished.periods.before, classes: finished.classes,
            result_source: {
              image: {
                id: 1, name: '提交时的前期影像', capture_date: '2025-03-06',
                resolution: null, resolution_x: '0.8000', resolution_y: '1.2000',
              },
              model: { id: 10, name: '提交时的模型', version: '1.4' },
            },
            artifact_check: { status: 'BUSY', missing: [] },
          },
          after: { status: 'FAILED', reason: '原影像已失效' },
        },
      } },
    })
  })
  try {
    await context.detect()
    const [before, after] = nodes(context.root).filter(node => node.class === 'period-panel')
    const text = node => nodes(node).map(child => child.text || '').join(' ')
    assert.match(text(before), /提交时的前期影像.*2025-03-06.*0\.8 × 1\.2 米\/像素.*提交时的模型.*暂时被占用.*耕地\s+1\s+公顷/s)
    assert.doesNotMatch(text(after), /提交时的前期影像|耕地\s+1\s+公顷/)
    assert.deepEqual(runtime.requests.map(request => request.method), ['POST'])
  } finally { context.app.unmount() }
})

test('分类对比切换全局面积偏好后即时更新两期面积与转移矩阵，无需重新计算', async () => {
  const context = await mount(async payload => completedChange(payload, 5000))
  try {
    await context.detect()
    const text = node => nodes(node).map(child => child.text || '').join(' ')
    const panels = nodes(context.root).filter(node => node.class === 'period-panel')
    const matrix = nodes(context.root).find(node => node.class === 'matrix-panel')
    assert.equal(panels.length, 2)
    const requests = runtime.requests.length
    for (const [unit, label, periodArea, matrixArea] of [
      ['m2', '平方米', '10,000', '60,000'],
      ['km2', '平方公里', '0.01', '0.06'],
      ['ha', '公顷', '1', '6'],
    ]) {
      await context.setUnit(unit)
      assert.equal(context.preferences.areaUnit, unit)
      for (const panel of panels) {
        assert.ok(text(panel).includes(label))
        assert.ok(nodes(panel).some(node => node.text === periodArea))
      }
      assert.ok(text(matrix).includes(label))
      assert.ok(nodes(matrix).some(node => node.text === matrixArea))
    }
    assert.equal(runtime.requests.length, requests)
  } finally { context.app.unmount() }
})

function processingChange(payload, phase, periods) {
  return {
    status: 'PROCESSING', phase, request_id: payload.request_id, result_id: 181,
    inputs: payload, periods,
  }
}

test('分类对比只在本次回执确认后提供本人任务入口，并显示服务端返回的两期真实排队状态', async () => {
  const confirmation = Promise.withResolvers()
  let submitted
  const context = await mount(async payload => {
    submitted = payload
    return {
      ...processingChange(payload, 'PREPARING', await confirmation.promise),
      task_id: 51, disposition: 'ACCEPTED', checking: true, heartbeat_at: '2026-09-10T00:00:05Z',
    }
  }, { query: async () => completedChange(submitted, 5000) })
  const receipt = () => nodes(context.root).find(node => node['aria-label'] === '已受理任务')
  try {
    await context.detect()
    assert.ok(!receipt(), '未收到回执时不显示已受理')
    assert.match(matrixProgress(context.root), /正在提交变化分析任务.*请暂时留在本页/)

    confirmation.resolve({
      before: { status: 'PROCESSING', task_status: 'QUEUED' },
      after: { status: 'PROCESSING', task_status: 'QUEUED' },
    })
    await flush()
    assert.match(matrixProgress(context.root), /正在核对任务状态/)
    assert.match(matrixProgress(context.root), /变化前\s+正在排队.*变化后\s+正在排队/)
    assert.ok(receipt())
    assert.deepEqual(nodes(receipt()).find(node => node.tag === 'RouterLink').to,
      { name: 'TaskCenter', query: { task: 51 } })

    nodes(context.root).find(node => node.tag === 'el-button'
      && nodes(node).some(child => child.text?.trim() === '立即查询')).onClick()
    await flush()
    assert.ok(!receipt(), '完成后不显示等待进度')
    assert.ok(nodes(context.root).some(node => node.text?.includes('任务编号 51')))

    runtime.selectors[0]({ id: 3, content_version: 'c'.repeat(32), image_name: '新变化前' })
    await flush()
    assert.ok(!receipt(), '新选图不显示上一次回执')
    assert.ok(!nodes(context.root).some(node => node.text?.includes('任务编号 51')))
  } finally { context.app.unmount() }
})

test('原页在制图期间显示已保存的矩阵，查询断开时仍可换单位', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const context = await mount(async payload => ({
    ...completedChange(payload, 5000),
    status: 'PROCESSING',
    phase: 'GENERATING_ARTIFACTS',
    matrix_status: 'READY',
    mapping_status: 'RUNNING',
    heartbeat_at: '2026-09-10T00:00:05Z',
    completed_at: null,
  }), {
    query: async () => { throw new AxiosError('offline', AxiosError.ERR_NETWORK) },
  })
  try {
    await context.detect()
    const matrix = nodes(context.root).find(node => node.class === 'matrix-panel')
    const matrixText = () => nodes(matrix).map(node => node.text || '').join(' ')
    assert.ok(nodes(matrix).some(node => node.tag === 'table'))
    assert.match(matrixText(), /计算于.*2026/)
    assert.match(matrixText(), /制图进行中/)
    assert.ok(nodes(matrix).some(node => node.text?.trim() === '查看历史详情'))
    assert.ok(nodes(context.root).some(node => node.text?.trim() === '导出 PDF'))

    t.mock.timers.tick(2000)
    await flush()
    assert.match(matrixText(), /暂时无法获取最新进度/)
    await context.setUnit('km2')
    assert.ok(nodes(matrix).some(node => node.text === '0.06'))
    assert.ok(!nodes(matrix).some(node => node.id === 'classification-retry'))
  } finally { context.app.unmount() }
})

test('原页停图时保留面积表和已有报告入口，其他页面完成补图后更新制图状态', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let submitted
  let status = 'RUNNING'
  const refreshedAttempt = '8fed86cb-ffe4-4c94-adf9-1f1c8fdec882'
  function snapshot() {
    return {
      ...completedChange(submitted, 5000),
      status: status === 'RUNNING' ? 'PROCESSING' : status === 'STOPPED' ? 'FAILED' : 'SUCCEEDED',
      phase: status === 'RUNNING' ? 'GENERATING_ARTIFACTS' : status,
      matrix_status: 'READY',
      mapping_status: status,
      mapping_attempt_id: status === 'SUCCEEDED' ? refreshedAttempt : submitted.request_id,
      mapping_can_stop: status === 'RUNNING',
      mapping_can_regenerate: status === 'STOPPED',
    }
  }
  const context = await mount(async payload => {
    submitted = payload
    return snapshot()
  }, {
    query: async () => snapshot(),
    mapping: async (url, payload) => {
      assert.match(url, /\/mapping\/stop$/)
      assert.deepEqual(payload, { expected_mapping_attempt_id: submitted.request_id })
      status = 'STOPPED'
      return snapshot()
    },
  })
  const button = label => nodes(context.root).find(node => node.tag === 'el-button'
    && nodes(node).map(part => part.text ?? '').join('').trim() === label)
  try {
    await context.detect()
    assert.ok(button('停止制图'), '正在制图时提供独立停止入口')
    button('停止制图').onClick()
    await flush()
    assert.match(nodes(context.root).map(node => node.text).join(' '), /变化面积表.*保留/)
    button('确认停止').onClick()
    await flush()
    assert.ok(nodes(context.root).some(node => node.tag === 'table'))
    assert.ok(button('重新生成转移图'))
    assert.ok(button('导出 PDF'))
    assert.match(matrixProgress(context.root), /请先重新生成变化转移图，再生成完整报告/)

    status = 'SUCCEEDED'
    t.mock.timers.tick(10_000)
    await flush()
    assert.ok(button('导出 PDF'))
    assert.equal(button('重新生成转移图'), undefined)
    assert.equal(runtime.requests.filter(({ method, url }) => method === 'POST' && url === '/change-results').length, 1)
  } finally { context.app.unmount() }
})

test('刷新恢复原矩阵，制图最终失败后仍可查看且不提供普通重试', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const matrixAt = '2026-09-10T00:00:05Z'
  let submitted
  const first = await mount(async payload => {
    submitted = payload
    return {
      ...completedChange(payload, 5000), status: 'PROCESSING', phase: 'GENERATING_ARTIFACTS',
      matrix_status: 'READY', mapping_status: 'RUNNING', heartbeat_at: matrixAt, completed_at: null,
    }
  })
  try { await first.detect() } finally { first.app.unmount() }

  const restored = await mount(undefined, {
    selectInputs: false,
    query: async () => ({
      ...completedChange(submitted, 5000), status: 'FAILED', phase: 'FAILED', matrix_status: 'READY',
      mapping_status: 'FAILED', completed_at: '2026-09-10T00:00:11Z',
      error_data: { retryable: false },
    }),
  })
  try {
    t.mock.timers.tick(2000)
    await flush()
    const display = nodes(restored.root)
    assert.ok(display.some(node => node.tag === 'table'))
    assert.ok(display.some(node => node.tag === 'time' && node.datetime === matrixAt))
    assert.match(matrixProgress(restored.root), /部分完成/)
    assert.match(matrixProgress(restored.root), /补齐转移栅格后可生成新的矢量文件/)
    assert.ok(display.some(node => node.text?.includes('制图失败，待补图')))
    assert.ok(!display.some(node => node.id === 'classification-retry'))
    assert.deepEqual(runtime.requests.map(({ method, url }) => [method, url]), [
      ['GET', `/change-results/${submitted.request_id}`],
    ])
  } finally { restored.app.unmount() }
})

test('部分完成的分类对比刷新查询期间仍显示任务详情', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const pending = Promise.withResolvers()
  let result
  const first = await mount(async payload => {
    result = {
      ...completedChange(payload, 5000), status: 'FAILED', phase: 'FAILED', matrix_status: 'READY',
      mapping_status: 'FAILED', completed_at: '2026-09-10T00:00:11Z',
      task_id: 51, error_data: { retryable: false },
    }
    return result
  })
  try {
    await first.detect()
    assert.match(matrixProgress(first.root), /部分完成/)
  } finally { first.app.unmount() }

  const restored = await mount(undefined, { selectInputs: false, query: () => pending.promise })
  try {
    t.mock.timers.tick(0)
    await flush()
    assert.deepEqual(runtime.requests.map(({ method, url }) => [method, url]), [
      ['GET', `/change-results/${result.request_id}`],
    ])
    const display = nodes(restored.root)
    const details = display.find(node => node['aria-label'] === '任务详情')
    assert.ok(details)
    assert.deepEqual(nodes(details).find(node => node.tag === 'RouterLink').to,
      { name: 'TaskCenter', query: { task: 51 } })
    assert.ok(!display.some(node => node['aria-label'] === '已受理任务'))
    assert.match(matrixProgress(restored.root), /变化分析部分完成.*变化面积表已保存/)
  } finally {
    pending.resolve(result)
    restored.app.unmount()
    await flush()
  }
})

for (const [mappingStatus, notice, name] of [
  ['LEGACY_NO_MAP', /旧记录原本没有转移图/, '原页允许为原本无图的旧记录导出报告'],
  ['UNVERIFIED', /暂时无法确认转移图来源，核实后可生成 PDF 报告/, '原页说明转移图来源不明时报告需等待核实'],
]) {
  test(name, async () => {
    const context = await mount(async payload => ({
      ...completedChange(payload, 5000), matrix_status: 'READY', mapping_status: mappingStatus,
    }))
    try {
      await context.detect()
      const display = nodes(context.root)
      assert.ok(display.some(node => node.tag === 'table'))
      assert.match(display.map(node => node.text ?? '').join(' '), notice)
      assert.ok(display.some(node => node.text?.trim() === '导出 PDF'))
    } finally { context.app.unmount() }
  })
}

function matrixProgress(root) {
  const progress = nodes(root).find(node => node['aria-label'] === '变化分析进度')
  assert.ok(progress, '转移矩阵中应显示变化分析进度')
  return nodes(progress).map(node => node.text?.trim()).filter(text => text && text !== 'v-if').join(' ')
}

test('服务器正在核对时保留最近可信进度和时间，立即查询只读取原编号', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let submitted
  const updatedAt = '2026-09-10T00:00:01Z'
  const snapshot = () => ({
    ...processingChange(submitted, 'ENSURING_AFTER', {
      before: { status: 'SUCCEEDED', result_id: 'before', identity_sha256: 'before-identity' },
      after: { status: 'PROCESSING', task_status: 'RUNNING', execution_stage: 'INFERENCING' },
    }),
    heartbeat_at: updatedAt,
  })
  const context = await mount(async payload => {
    submitted = payload
    return snapshot()
  }, { query: async () => ({
    ...snapshot(),
    checking: true,
    periods: { before: { status: 'PENDING' }, after: { status: 'PROCESSING' } },
  }) })
  try {
    await context.detect()
    t.mock.timers.tick(2000)
    await flush()

    const progress = matrixProgress(context.root)
    assert.match(progress, /正在核对任务状态/)
    assert.match(progress, /变化前\s+分类结果已就绪/)
    assert.match(progress, /变化后\s+正在分类/)
    assert.equal(nodes(context.root).find(node => node.tag === 'time')?.datetime, updatedAt)
    assert.equal(context.detectButton().disabled, true)
    assert.doesNotMatch(context.detectButton().children.map(node => node.text).join(''), /重试任务/)
    assert.deepEqual(runtime.messages, [])

    runtime.query = async () => completedChange(submitted, 5000)
    const queryButton = nodes(context.root).find(node => node.tag === 'el-button'
      && nodes(node).some(child => child.text?.trim() === '立即查询'))
    assert.ok(queryButton)
    queryButton.onClick()
    await flush()
    assert.deepEqual(runtime.requests.map(({ method, url }) => [method, url]), [
      ['POST', '/change-results'], ['GET', `/change-results/${submitted.request_id}`],
      ['GET', `/change-results/${submitted.request_id}`],
    ])
    assert.ok(nodes(context.root).some(node => node.tag === 'table'))
  } finally { context.app.unmount() }
})

test('仅用旧响应可确认的事实分别显示两期进度', async () => {
  const context = await mount(async payload => processingChange(payload, 'ENSURING_AFTER', {
    before: { status: 'SUCCEEDED', result_id: 'before', identity_sha256: 'before-identity' },
    after: { status: 'PROCESSING' },
  }))
  try {
    await context.detect()
    const progress = matrixProgress(context.root)
    assert.match(progress, /变化前\s+分类结果已就绪/)
    assert.match(progress, /变化后\s+正在处理分类结果/)
    assert.doesNotMatch(progress, /使用已有的分类结果|已排队|正在分类|\d+%/)
  } finally { context.app.unmount() }
})

test('分类对比逐期说明服务等待原因并保留已完成期次', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const before = {
    status: 'SUCCEEDED', source: 'REUSED', result_id: 'before', identity_sha256: 'before-identity',
  }
  const steps = [
    [{ task_status: 'QUEUED', wait_reason: 'QUEUED' }, /正在排队，轮到后会自动开始/],
    [{ task_status: 'QUEUED', wait_reason: 'WORKER_OFFLINE' }, /推理服务尚未启动/],
    [{ task_status: 'RUNNING', wait_reason: 'WORKER_UNRESPONSIVE' }, /推理服务暂时无响应/],
    [{ wait_reason: 'VERIFYING' }, /正在核对原任务状态/],
    [{ task_status: 'RUNNING', execution_stage: 'INFERENCING' }, /正在分类/],
  ]
  let submitted
  let current = 0
  const snapshot = () => {
    const [after] = steps[current]
    const checking = after.wait_reason === 'VERIFYING'
    return {
      ...processingChange(submitted, 'ENSURING_AFTER', {
        before: checking ? { status: 'PENDING' } : before,
        after: { status: 'PROCESSING', source: 'CREATED', ...after },
      }),
      checking,
      heartbeat_at: '2026-09-10T00:00:01Z',
    }
  }
  const context = await mount(async payload => {
    submitted = payload
    return snapshot()
  }, { query: async () => current === steps.length ? completedChange(submitted, 5000) : snapshot() })
  try {
    await context.detect()
    for (const [, expected] of steps) {
      await flush()
      const progress = matrixProgress(context.root)
      assert.match(progress, /变化前\s+使用已有的分类结果\s+分类结果已就绪/)
      assert.match(progress, expected)
      assert.equal(context.detectButton().disabled, true)
      current += 1
      t.mock.timers.tick(2000)
    }

    await flush()
    assert.ok(nodes(context.root).some(node => node.tag === 'table'))
    assert.deepEqual(runtime.requests.map(({ method, url }) => [method, url]), [
      ['POST', '/change-results'], ...steps.map(() => ['GET', `/change-results/${submitted.request_id}`]),
    ])
  } finally { context.app.unmount() }
})

// #49 尚未交付。以下扩展样例用于验证前端展示，对应字段需与真实响应核对。
test('分别展示复用、排队和作业执行，只在明确上报后显示正在分类', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const before = {
    status: 'SUCCEEDED', source: 'REUSED', result_id: 'before', identity_sha256: 'before-identity',
  }
  const stages = [
    { task_status: 'RUNNING' },
    { task_status: 'RUNNING', execution_stage: 'PREPARING' },
    { task_status: 'RUNNING', execution_stage: 'INFERENCING' },
  ]
  let submitted
  const context = await mount(async payload => {
    submitted = payload
    return processingChange(payload, 'ENSURING_AFTER', {
      before,
      after: { status: 'PROCESSING', source: 'CREATED', task_status: 'QUEUED' },
    })
  }, {
    query: async () => processingChange(submitted, 'ENSURING_AFTER', {
      before,
      after: { status: 'PROCESSING', source: 'CREATED', ...stages.shift() },
    }),
  })
  try {
    await context.detect()
    assert.match(matrixProgress(context.root), /变化前\s+使用已有的分类结果\s+分类结果已就绪/)
    assert.match(matrixProgress(context.root), /变化后\s+本次需要生成分类结果\s+正在排队，轮到后会自动开始/)

    for (const expected of [/正在处理/, /正在准备分类/, /正在分类/]) {
      t.mock.timers.tick(2000)
      await flush()
      const progress = matrixProgress(context.root)
      assert.match(progress, /变化前\s+使用已有的分类结果\s+分类结果已就绪/)
      assert.match(progress, expected)
      if (stages.length > 0) assert.doesNotMatch(progress, /正在分类|\d+%/)
    }
  } finally { context.app.unmount() }
})

test('按服务端阶段推进到计算矩阵、生成结果文件和完成，并保留矩阵', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const submission = Promise.withResolvers()
  const phases = ['COMPUTING_MATRIX', 'GENERATING_ARTIFACTS']
  let submitted
  const context = await mount(payload => {
    submitted = payload
    return submission.promise
  }, {
    query: async () => {
      const result = completedChange(submitted, 5000)
      return phases.length === 0 ? result : processingChange(submitted, phases.shift(), result.periods)
    },
  })
  try {
    await context.detect()
    const progress = matrixProgress(context.root)
    assert.match(progress, /检查输入.*准备任务.*两期分类.*计算转移矩阵.*生成结果文件.*完成/)
    assert.match(progress, /正在提交变化分析任务.*请暂时留在本页/)

    submission.resolve(processingChange(submitted, 'PREPARING', {
      before: { status: 'PENDING' }, after: { status: 'PENDING' },
    }))
    await flush()
    assert.match(matrixProgress(context.root), /正在检查所选影像和模型.*完成后可在“变化历史”查看结果/)

    for (const [step, expected] of [[3, /正在计算变化矩阵/], [4, /正在生成结果文件/], [6, /变化分析已完成/]]) {
      t.mock.timers.tick(2000)
      await flush()
      assert.match(matrixProgress(context.root), expected)
      assert.equal(nodes(context.root).find(node => node.tag === 'ol').active, step)
    }
    assert.ok(nodes(context.root).some(node => node.tag === 'table'))
  } finally { context.app.unmount() }
})

test('超时后保留成功期次，只显示失败期次及其公开原因', async () => {
  const context = await mount(async payload => ({
    ...processingChange(payload, 'FAILED', {
      before: { status: 'SUCCEEDED', source: 'REUSED', result_id: 'before', identity_sha256: 'before-identity' },
      after: {
        status: 'PENDING', source: 'CREATED', task_status: 'TIMEOUT',
        failure: { code: 'TIMEOUT', message: '推理容器超过运行时限', internal_detail: 'worker-internal-detail' },
      },
    }),
    status: 'FAILED', error_message: '识别执行失败', error_data: { retryable: true },
  }))
  try {
    await context.detect()
    const progress = matrixProgress(context.root)
    assert.match(progress, /完成\s+检测失败\s+识别执行失败/)
    assert.equal(nodes(context.root).some(node => node.tag === 'li' && node.status === 'error'), false)
    assert.match(progress, /变化前\s+使用已有的分类结果\s+分类结果已就绪/)
    assert.match(progress, /变化后\s+本次需要生成分类结果\s+分类超时\s+推理容器超过运行时限/)
    assert.equal(nodes(context.root).filter(node => node.text?.includes('推理容器超过运行时限')).length, 1)
    assert.doesNotMatch(progress, /worker-internal-detail/)
    const cards = nodes(context.root).filter(node => node.class === 'status-card')
    assert.deepEqual(cards.map(card => card.loading), [false, false])
    assert.match(cards[0].children[0].text, /本期分类结果已就绪.*两期对比还没完成/)
    assert.match(cards[1].children[0].text, /本期面积暂不可用.*检测进度/)
  } finally { context.app.unmount() }
})

test('明确的服务器异常只提示一次，两期没有结果时同时停止加载', async () => {
  const context = await mount(async payload => ({
    ...processingChange(payload, 'FAILED', {
      before: { status: 'PENDING' }, after: { status: 'PENDING' },
    }),
    status: 'FAILED', error_code: 'INTERNAL_ERROR', error_message: '服务器出现问题，请联系开发人员',
  }))
  try {
    await context.detect()
    const matches = nodes(context.root).filter(node => node.text?.includes('服务器出现问题，请联系开发人员'))
    assert.equal(matches.length, 1)
    assert.equal(matches[0].role, 'status')
    assert.deepEqual(runtime.messages, [])
    const cards = nodes(context.root).filter(node => node.class === 'status-card')
    assert.deepEqual(cards.map(card => card.loading), [false, false])
  } finally { context.app.unmount() }
})

test('真实旧契约的查询超时保留前期结果就绪和后期公开原因', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let requestId
  const context = await mount(async payload => {
    requestId = payload.request_id
    return processingChange(payload, 'ENSURING_AFTER', {
      before: { status: 'SUCCEEDED', result_id: 'before', identity_sha256: 'b'.repeat(64) },
      after: { status: 'PROCESSING' },
    })
  }, {
    query: async () => {
      throw new AxiosError('Request failed with status code 422', undefined, undefined, undefined, {
        status: 422, headers: {}, data: {
          code: 422, message: '识别执行失败', data: {
            request_id: requestId, status: 'FAILED', phase: 'FAILED', retryable: true,
            periods: { after: { status: 'FAILED', reason: 'TIMEOUT: 推理容器超过运行时限' } },
          },
        },
      })
    },
  })
  try {
    await context.detect()
    t.mock.timers.tick(2000)
    await flush()
    const progress = matrixProgress(context.root)
    assert.match(progress, /变化前\s+分类结果已就绪/)
    assert.match(progress, /变化后\s+分类超时\s+推理容器超过运行时限/)
    const cards = nodes(context.root).filter(node => node.class === 'status-card')
    assert.deepEqual(cards.map(card => card.loading), [false, false])
    assert.match(cards[0].children[0].text, /本期分类结果已就绪.*两期对比还没完成/)
    assert.match(cards[1].children[0].text, /本期面积暂不可用.*检测进度/)
    const areaButtons = nodes(context.root).filter(node => node.class === 'period-panel')
      .map(panel => nodes(panel).find(node => node.tag === 'el-button'))
    assert.deepEqual(areaButtons.map(button => button.disabled), [true, true])
  } finally { context.app.unmount() }
})

test('稀疏失败响应保留本请求确认的两期来源，重试时按新请求重新显示', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let submitted
  let queries = 0
  const context = await mount(async payload => {
    submitted = payload
    return processingChange(payload, 'ENSURING_AFTER', {
      before: { status: 'SUCCEEDED', source: 'REUSED', result_id: 'before', identity_sha256: 'before-identity' },
      after: { status: 'PROCESSING', source: 'CREATED', task_status: 'RUNNING', execution_stage: 'INFERENCING' },
    })
  }, {
    query: async () => {
      if (queries++ === 0) throw new AxiosError('Network Error', AxiosError.ERR_NETWORK)
      throw { isAxiosError: true, response: { status: 422, data: {
        message: '识别执行失败', data: {
          request_id: submitted.request_id, status: 'FAILED', retryable: true,
          periods: { after: { status: 'FAILED', reason: '推理未产生完整分类掩膜' } },
        },
      } } }
    },
    retry: async (_url, payload) => processingChange({ ...submitted, ...payload }, 'PREPARING', {
      before: { status: 'PENDING' }, after: { status: 'PENDING' },
    }),
  })
  try {
    await context.detect()
    assert.match(matrixProgress(context.root), /变化后\s+本次需要生成分类结果\s+正在分类/)
    for (let attempt = 0; attempt < 2; attempt += 1) {
      t.mock.timers.tick(2000)
      await flush()
    }
    const failed = matrixProgress(context.root)
    assert.match(failed, /变化前\s+使用已有的分类结果\s+分类结果已就绪/)
    assert.match(failed, /变化后\s+本次需要生成分类结果\s+分类失败\s+推理未产生完整分类掩膜/)
    assert.doesNotMatch(failed, /正在排队，轮到后会自动开始|正在分类/)

    await context.retryChange()
    assert.doesNotMatch(matrixProgress(context.root), /使用已有的分类结果|本次需要生成分类结果|推理未产生/)
    assert.notEqual(runtime.requests.at(-1).payload.request_id, submitted.request_id)
  } finally { context.app.unmount() }
})

test('刷新后首次查询即超时，从 422 响应恢复前期就绪、两期来源和后期公开原因', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let requestId
  const before = {
    status: 'SUCCEEDED', result_id: 'before', identity_sha256: 'b'.repeat(64),
    source: 'REUSED', task_status: 'SUCCEEDED',
  }
  const first = await mount(async payload => {
    requestId = payload.request_id
    return processingChange(payload, 'PREPARING', {
      before, after: { status: 'PENDING', source: 'CREATED', task_status: 'QUEUED' },
    })
  })
  try { await first.detect() } finally { first.app.unmount() }

  const restored = await mount(undefined, {
    selectInputs: false,
    query: async () => {
      throw new AxiosError('Request failed with status code 422', undefined, undefined, undefined, {
        status: 422, headers: {}, data: {
          code: 422, message: '识别执行失败', data: {
            request_id: requestId, status: 'FAILED', phase: 'FAILED', retryable: true,
            error_code: 'IDENTIFICATION_EXECUTION_FAILED',
            periods: {
              before,
              after: {
                status: 'TIMEOUT', source: 'CREATED', task_status: 'TIMEOUT',
                failure: { code: 'TIMEOUT', message: '推理容器超过运行时限' },
                reason: 'TIMEOUT: 推理容器超过运行时限',
              },
            },
          },
        },
      })
    },
  })
  try {
    t.mock.timers.tick(2000)
    await flush()
    assert.deepEqual(runtime.requests.map(({ method, url }) => [method, url]), [
      ['GET', `/change-results/${requestId}`],
    ])
    const progress = matrixProgress(restored.root)
    assert.match(progress, /变化前\s+使用已有的分类结果\s+分类结果已就绪/)
    assert.match(progress, /变化后\s+本次需要生成分类结果\s+分类超时\s+推理容器超过运行时限/)
    const cards = nodes(restored.root).filter(node => node.class === 'status-card')
    assert.deepEqual(cards.map(card => card.loading), [false, false])
    assert.match(cards[0].children[0].text, /本期分类结果已就绪.*两期对比还没完成/)
    assert.match(cards[1].children[0].text, /本期面积暂不可用.*检测进度/)
    assert.equal(restored.detectButton().disabled, false)
  } finally { restored.app.unmount() }
})

test('刷新后按原编号恢复，两期可独立展示不同的作业执行阶段', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let submitted
  const first = await mount(async payload => {
    submitted = payload
    return processingChange(payload, 'ENSURING_BEFORE', {
      before: { status: 'PROCESSING', source: 'WAITING', task_status: 'QUEUED' },
      after: { status: 'PENDING', source: 'CREATED', task_status: 'QUEUED' },
    })
  })
  try {
    await first.detect()
    assert.match(matrixProgress(first.root), /变化前\s+正在等待之前的分类任务完成\s+正在排队，轮到后会自动开始/)
  } finally { first.app.unmount() }

  const restored = await mount(async () => { throw new Error('恢复任务时不应重新提交') }, {
    selectInputs: false,
    query: async () => processingChange(submitted, 'ENSURING_BEFORE', {
      before: { status: 'PROCESSING', source: 'WAITING', task_status: 'RUNNING', execution_stage: 'PREPARING' },
      after: { status: 'PENDING', source: 'CREATED', task_status: 'RUNNING', execution_stage: 'INFERENCING' },
    }),
  })
  try {
    assert.match(matrixProgress(restored.root), /正在核对上次未完成的变化分析/)
    assert.match(matrixProgress(restored.root), /正在排队，轮到后会自动开始/)
    t.mock.timers.tick(1999)
    await flush()
    assert.equal(runtime.requests.length, 0)
    t.mock.timers.tick(1)
    await flush()
    assert.deepEqual(runtime.requests.map(({ method, url }) => [method, url]), [
      ['GET', `/change-results/${submitted.request_id}`],
    ])
    const progress = matrixProgress(restored.root)
    assert.match(progress, /变化前\s+正在等待之前的分类任务完成\s+正在准备分类/)
    assert.match(progress, /变化后\s+本次需要生成分类结果\s+正在分类/)
  } finally { restored.app.unmount() }
})

test('暂缺来源时沿用本请求确认的来源，同一份分类结果在新请求中可显示不同来源', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let submitted
  let queries = 0
  const context = await mount(async payload => {
    const result = completedChange(payload, 5000)
    if (submitted !== undefined) {
      result.periods.before.source = 'REUSED'
      return result
    }
    submitted = payload
    result.periods.before.source = 'CREATED'
    return processingChange(payload, 'COMPUTING_MATRIX', result.periods)
  }, {
    query: async () => {
      const result = completedChange(submitted, 5000)
      return queries++ === 0
        ? processingChange(submitted, 'GENERATING_ARTIFACTS', result.periods)
        : result
    },
  })
  try {
    await context.detect()
    assert.match(matrixProgress(context.root), /变化前\s+本次需要生成分类结果\s+分类结果已就绪/)

    for (const phase of [/正在生成结果文件/, /变化分析已完成/]) {
      t.mock.timers.tick(2000)
      await flush()
      const progress = matrixProgress(context.root)
      assert.match(progress, phase)
      assert.match(progress, /变化前\s+本次需要生成分类结果\s+分类结果已就绪/)
    }

    await context.detect()
    assert.match(matrixProgress(context.root), /变化前\s+使用已有的分类结果\s+分类结果已就绪/)
    assert.doesNotMatch(matrixProgress(context.root), /本次需要生成分类结果/)
    assert.notEqual(runtime.requests[0].payload.request_id, runtime.requests.at(-1).payload.request_id)
  } finally { context.app.unmount() }
})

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
    } finally {
      context.app.unmount()
      sessionStorage.removeItem('change-analysis:7')
    }
  }
})

function readyVector(query) {
  return { ...query, id: query.format === 'gpkg' ? 50 : 51, status: 'ready',
    expires_at: new Date(Date.now() + 3600000).toISOString(), size_bytes: 500, reason: null }
}

function vectorDownloadButton(root) {
  return nodes(root).find(node => node.tag === 'button' && node.text?.trim() === '下载矢量')
}

test('分类对比完成后可从结果页选择和下载两种矢量格式', async () => {
  const context = await mount(async payload => completedChange(payload, 5000))
  const queries = []
  runtime.vectorLookup = query => { queries.push(query); return readyVector(query) }
  runtime.vectorAuthorize = config => {
    assert.equal(config.responseType, undefined)
    assert.equal(config.timeout, 1_800_000)
    return { url: `/api${config.url}/file/direct` }
  }
  const downloads = []
  globalThis.document = { createElement: () => ({ click() { downloads.push(this.href) } }) }
  try {
    assert.ok(!nodes(context.root).some(node => node['aria-label'] === '矢量格式'))
    await context.detect()
    const select = nodes(context.root).find(node => node['aria-label'] === '矢量格式')
    assert.ok(select, '成功结果应提供矢量格式选择')
    assert.deepEqual(nodes(select).filter(node => node.tag === 'option').map(node => node.text.trim()),
      ['GeoPackage', 'Shapefile ZIP'])
    assert.ok(vectorDownloadButton(context.root))
    await vectorDownloadButton(context.root).onClick()
    select.onChange({ target: { value: 'shp' } })
    await flush()
    assert.deepEqual(downloads, ['/api/exports/50/download/file/direct'])
    await vectorDownloadButton(context.root).onClick()
    assert.deepEqual(queries, [
      { source: 'classification_change', result_id: '181', format: 'gpkg' },
      { source: 'classification_change', result_id: '181', format: 'shp' },
    ])
    assert.deepEqual(downloads, ['/api/exports/50/download/file/direct', '/api/exports/51/download/file/direct'])
  } finally {
    delete globalThis.document
    context.app.unmount()
  }
})

test('矢量下载授权超时显示中文提示并允许重试', async () => {
  const context = await mount(async payload => completedChange(payload, 5000))
  runtime.vectorLookup = readyVector
  runtime.vectorAuthorize = async () => {
    throw Object.assign(new Error('timeout of 1800000ms exceeded'), { isAxiosError: true, code: 'ECONNABORTED' })
  }
  try {
    await context.detect()
    await vectorDownloadButton(context.root).onClick()
    await flush()
    assert.match(nodes(context.root).find(node => node.role === 'alert').text, /下载授权超时，请重试下载/)
    assert.equal(vectorDownloadButton(context.root).disabled, false)
  } finally { context.app.unmount() }
})

const unavailableHint = '这次没有下载成功，请稍后重新下载'
const upstreamDetail = 'Upstream failed: /srv/private/result.tif'
const publicReason = '矢量导出服务暂时暂停，请稍后重试'

for (const [name, status, body, contentType, expected] of [
  ['HTML 代理错误', 502, `<html>${upstreamDetail}</html>`, 'text/html', unavailableHint],
  ['JSON 代理错误', 502, { message: upstreamDetail },
    'application/json', unavailableHint],
  ['响应码与请求状态不符', 502, { code: 500, message: upstreamDetail },
    'application/json', unavailableHint],
  ['后端公开原因', 503, { code: 503, message: publicReason, data: null },
    'application/json', publicReason],
]) {
  test(`矢量下载只在操作旁显示可公开的提示（${name}）`, async () => {
    const context = await mount(async payload => completedChange(payload, 5000))
    runtime.vectorLookup = readyVector
    runtime.vectorAuthorize = async config => {
      throw new AxiosError(upstreamDetail, undefined, config, undefined, {
        status, headers: { 'content-type': contentType }, config, data: body,
      })
    }
    try {
      await context.detect()
      await vectorDownloadButton(context.root).onClick()
      await flush()
      const alerts = nodes(context.root).filter(node => node.role === 'alert')
        .map(node => node.text)
      assert.deepEqual(alerts, [expected])
      assert.deepEqual(runtime.messages, [])
      assert.equal(vectorDownloadButton(context.root).disabled, false)
    } finally { context.app.unmount() }
  })
}

test('矢量下载断网时提供重试提示，主动取消时保持安静', async () => {
  const context = await mount(async payload => completedChange(payload, 5000))
  runtime.vectorLookup = readyVector
  try {
    await context.detect()
    const alerts = () => nodes(context.root).filter(node => node.role === 'alert')
      .map(node => node.text)
    runtime.vectorAuthorize = async () => { throw new AxiosError('Network Error', AxiosError.ERR_NETWORK) }
    await vectorDownloadButton(context.root).onClick()
    await flush()
    assert.deepEqual(alerts(), ['网络连接失败，请检查网络后重新查询'])

    runtime.vectorAuthorize = async () => { throw new CanceledError() }
    await vectorDownloadButton(context.root).onClick()
    await flush()
    assert.deepEqual(alerts(), [])
    assert.deepEqual(runtime.messages, [])
    assert.equal(vectorDownloadButton(context.root).disabled, false)
  } finally { context.app.unmount() }
})

test('检测提交明确被拒绝时只在原操作旁提示一次并保留两期选择', async () => {
  const context = await mount(async () => { throw unavailable() })
  try {
    await context.detect()
    const notices = () => nodes(context.root).filter(node => node.role === 'status' && node.text?.includes(reason))
    assert.equal(notices().length, 1)
    assert.match(notices()[0].text, /所选影像和模型仍保留在本页/)
    assert.deepEqual(runtime.messages, [])
    const cards = nodes(context.root).filter(node => node.class === 'status-card')
    assert.equal(cards.length, 2)
    for (const card of cards) {
      assert.equal(card.loading, false, '任务已失败，两期面积面板都必须停止加载')
      assert.ok(!nodes(card).some(node => node.text === reason))
    }
    const periodPanels = nodes(context.root).filter(node => node.class === 'period-panel')
    for (const panel of periodPanels) {
      assert.equal(nodes(panel).find(node => node.tag === 'el-button').disabled, true)
    }
    await context.setUnit('m2')
    assert.equal(notices().length, 1)
    await context.detect()
    assert.equal(notices().length, 1)
    assert.deepEqual(runtime.messages, [])
  } finally { context.app.unmount() }
})

test('提交回执未到时可以立即查询，迟到的提交回执不覆盖查询结果', async () => {
  const submission = Promise.withResolvers()
  const query = Promise.withResolvers()
  let submitted
  const context = await mount(payload => {
    submitted = payload
    return submission.promise
  }, { query: async () => query.promise })
  try {
    await context.detect()
    const queryButton = () => nodes(context.root).find(node => node.tag === 'el-button'
      && nodes(node).some(child => child.text?.trim() === '立即查询'))
    assert.ok(queryButton())
    queryButton().onClick()
    await flush()
    assert.equal(queryButton().loading, true)
    queryButton().onClick()
    await flush()
    assert.deepEqual(runtime.requests.map(({ method, url }) => [method, url]), [
      ['POST', '/change-results'], ['GET', `/change-results/${submitted.request_id}`],
    ])

    query.resolve(completedChange(submitted, 5000))
    await flush()
    assert.match(matrixProgress(context.root), /变化分析已完成/)
    submission.resolve(processingChange(submitted, 'PREPARING', {
      before: { status: 'PENDING' }, after: { status: 'PENDING' },
    }))
    await flush()
    assert.match(matrixProgress(context.root), /变化分析已完成/)
    assert.equal(runtime.requests.length, 2)
  } finally { context.app.unmount() }
})

test('提交超时立即按原编号确认，持续 404 达到自动查询上限后可立即查询', async t => {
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
    assert.match(text(status()), /正在核对检测任务是否已提交。原任务编号已保留.*勿重复提交/)
    assert.notEqual(status().loading, true, '查询提示须可见')
    assert.equal(context.detectButton().disabled, true)

    confirmation.reject({ isAxiosError: true, response: { status: 404 } })
    await flush()
    assert.match(text(status()), /系统将在 2 秒后自动查询/)
    for (const delay of [2000, 4000, 8000]) {
      t.mock.timers.tick(delay)
      await flush()
    }
    assert.match(text(status()), /暂未查到任务.*原任务编号已保留.*立即查询.*不要重新提交.*请保留本页/)
    assert.notEqual(status().loading, true)
    const periods = nodes(context.root).filter(node => node.class === 'status-card')
    assert.deepEqual(periods.map(card => card.loading), [false, false])
    assert.equal(context.detectButton().disabled, true)
    assert.deepEqual(runtime.messages, [])

    runtime.selectors[1]({ id: 2, content_version: 'b'.repeat(32), image_name: '变化后', capture_date: '2026-09-10' })
    await flush()
    assert.match(text(status()), /暂未查到任务.*立即查询/)
    const modelSelect = nodes(context.root).find(node => node.tag === 'el-select' && node.placeholder === '请选择模型')
    modelSelect['onUpdate:modelValue'](10)
    await flush()
    assert.match(text(status()), /暂未查到任务.*立即查询/)
    assert.equal(context.detectButton().disabled, true)

    t.mock.timers.tick(60_000)
    await flush()
    const previousRequests = [['POST', '/change-results'], ...Array.from({ length: 4 }, () => ['GET', requestUrl])]
    assert.deepEqual(requests(), previousRequests)

    runtime.query = async () => completedChange(submitted, 5000)
    const continueButton = nodes(context.root).find(node => node.tag === 'el-button' && text(node).trim() === '立即查询')
    continueButton.onClick()
    await flush()
    assert.deepEqual(requests(), [...previousRequests, ['GET', requestUrl]])
    assert.ok(nodes(context.root).some(node => node.tag === 'table'))
  } finally { context.app.unmount() }
})

test('提交核对期间保留原编号，换图才允许开启另一项检测', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const context = await mount(async () => {
    throw { isAxiosError: true, response: { status: 504 } }
  }, { query: async () => { throw { isAxiosError: true, code: 'ECONNABORTED', message: 'timeout' } } })
  try {
    await context.detect()
    const [{ payload: first }, confirmation] = runtime.requests
    assert.equal(confirmation.url, `/change-results/${first.request_id}`)
    assert.match(nodes(context.root).map(node => node.text || '').join(' '), /查询超时/)
    assert.equal(context.detectButton().disabled, true)
    runtime.create = async payload => completedChange(payload, 5000)
    assert.equal(runtime.requests.length, 2)
    runtime.selectors[1]({ id: 3, content_version: 'c'.repeat(32), image_name: '新影像', capture_date: '2026-09-11' })
    await flush()
    t.mock.timers.tick(60_000)
    await flush()
    await context.detect()
    const { request_id: secondId, ...secondInputs } = runtime.requests[2].payload
    assert.notEqual(secondId, first.request_id)
    assert.equal(runtime.requests.length, 3)
    assert.deepEqual(secondInputs, { before_image_id: 1, after_image_id: 3, model_id: 10,
      before_image_content_version: 'a'.repeat(32), after_image_content_version: 'c'.repeat(32),
      selected_model_version_id: 1, selected_model_version: 'v1',
    })
    assert.equal(runtime.requests[2].url, '/change-results')
    assert.ok(nodes(context.root).some(node => node.tag === 'table'))
  } finally { context.app.unmount() }
})

test('旧编号已删除时停止查询，员工重新检测才用新编号提交原选择', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let submitted
  const context = await mount(async payload => {
    submitted = payload
    throw new AxiosError('timeout', AxiosError.ECONNABORTED)
  }, { query: async () => {
    throw new AxiosError('Gone', undefined, undefined, undefined, {
      status: 410,
      data: {
        code: 410,
        message: '这次检测的结果已删除',
        data: { request_id: submitted.request_id, error_code: 'CHANGE_RESULT_DELETED' },
      },
    })
  } })
  try {
    await context.detect()
    const first = submitted
    const text = node => nodes(node).map(child => child.text || '').join(' ')
    const status = nodes(context.root).find(node => node.class === 'matrix-status')
    assert.match(text(status), /结果已删除.*所选影像和模型仍保留/)
    assert.match(text(context.detectButton()), /重新检测/)
    assert.ok(!nodes(context.root).some(node => node.tag === 'el-button' && text(node).trim() === '立即查询'))
    assert.deepEqual(nodes(context.root).filter(node => node.class === 'status-card').map(card => card.loading), [false, false])
    assert.deepEqual(runtime.messages, [])

    t.mock.timers.tick(60_000)
    await flush()
    assert.deepEqual(runtime.requests.map(({ method }) => method), ['POST', 'GET'])

    runtime.create = async payload => completedChange(payload, 5000)
    await context.detect()
    const { request_id: newId, ...inputs } = runtime.requests[2].payload
    assert.notEqual(newId, first.request_id)
    assert.deepEqual(inputs, { before_image_id: 1, after_image_id: 2, model_id: 10,
      before_image_content_version: 'a'.repeat(32), after_image_content_version: 'b'.repeat(32),
      selected_model_version_id: 1, selected_model_version: 'v1',
    })
    assert.deepEqual(runtime.requests.map(({ method }) => method), ['POST', 'GET', 'POST'])
    assert.ok(nodes(context.root).some(node => node.tag === 'table'))
  } finally { context.app.unmount() }
})

test('换图后忽略旧请求的迟到失败，不弹出过期提示', async () => {
  const pending = Promise.withResolvers()
  const context = await mount(() => pending.promise)
  try {
    await context.detect()
    runtime.selectors[1]({ id: 3, content_version: 'c'.repeat(32), image_name: '新的变化后' })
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
    assert.deepEqual(runtime.messages, [])
    assert.match(matrixProgress(context.root), /识别执行失败/)
    const pageText = nodes(context.root).map(node => node.text || '').join(' ')
    assert.match(matrixProgress(context.root), /变化后\s+分类失败\s+模型推理失败/)
    assert.match(pageText, /重试原任务/)
    assert.match(pageText, /使用当前版本新建检测/)
    t.mock.timers.tick(60_000)
    await flush()
    assert.deepEqual(runtime.requests.map(({ method }) => method), ['POST'])

    runtime.selectors[0]({ id: 1, content_version: 'a'.repeat(32), image_name: '变化前', capture_date: '2026-09-10' })
    await flush()
    await context.retryChange()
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
  } finally { context.app.unmount() }
})
