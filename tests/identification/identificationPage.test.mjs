/* eslint vue/one-component-per-file: "off" -- Only network, map and UI adapters are replaced. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError, CanceledError } from 'axios'
import { setImmediate } from 'node:timers/promises'
import { createPinia } from 'pinia'
import { defineComponent, h, nextTick } from 'vue'
import { vectorFile } from '../support/responseFile.mjs'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'

const runtime = { queries: [], submissions: [], messages: [], result: null, vector: null }
globalThis.__identificationPage = runtime
const server = await createTestServer({
  ssr: { noExternal: ['element-plus', 'vue-router'] },
  plugins: [{
    name: 'identification-page-test', enforce: 'pre',
    resolveId(id) {
      if (id === 'element-plus' || id === 'vue-router') return `\0identification-test:${id}`
    },
    load(id) {
      if (id === '\0identification-test:element-plus') return `export const ElMessage = {
        error(message) { globalThis.__identificationPage.messages.push(message) },
        warning(message) { globalThis.__identificationPage.messages.push(message) }
      }`
      if (id === '\0identification-test:vue-router') return `export const useRouter = () => ({ push() {} });
        export const useRoute = () => globalThis.__identificationPage.route`
      if (id.endsWith('/utils/http/request.ts')) return `export default {
        get: (url, config) => globalThis.__identificationPage.get(url, config),
        post: (url, data) => globalThis.__identificationPage.post(url, data),
      }`
      if (id.endsWith('/BaseOlMap.vue')) return `import { defineComponent, h, onMounted } from 'vue';
        export default defineComponent({ emits: ['ready'], setup(_, { emit }) {
          onMounted(() => emit('ready', { addLayer() {}, removeLayer() {},
            getView: () => ({ fit() {}, cancelAnimations() {}, getProjection: () => 'EPSG:3857' }),
          }));
          return () => h('map-adapter')
        } })`
      if (id.endsWith('.vue')) return compileTestComponent(id, 'identification-page-test')
    },
  }],
})
const { default: Page } = await server.ssrLoadModule('/src/views/identification/detection/index.vue')
const { useImageCatalogStore } = await server.ssrLoadModule('/src/stores/imageCatalog.ts')
const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
const { markRequestErrorNotified } = await server.ssrLoadModule('/src/utils/http/apiError.ts')
const sourceImage = {
  id: 1, image_name: '测试影像', bbox: [100, 30, 102, 31], wms_url: null, layer_name: null,
}
const availableModel = {
  id: 10, model_name: '新登记的地物模型', model_type: 'land-cover', description: null,
  tags: [], production_version_id: 20, availability: 'AVAILABLE', business_capabilities: ['land-cover'], updated_at: '2026-10-26',
  version: { id: 20, version: '1.0', status: 'AVAILABLE', framework: 'Any framework', input_description: 'RGB',
    input_bands: [1, 2, 3], resource_requirements: { cpu_cores: 2, memory_mb: 4096, gpu_count: 1 } },
}
function nodes(node) { return [node, ...(node.children || []).flatMap(nodes)] }
function textOf(node) { return (node.text || '') + (node.children || []).map(textOf).join('') }
async function flush() { await setImmediate(); await nextTick() }
function button(root, label) { return nodes(root).find(node => node.tag === 'el-button' && textOf(node).trim() === label) }
function identifyButton(root) { return button(root, '地物识别') }
function selectFor(root, placeholder) { return nodes(root).find(node => node.tag === 'el-select' && node.placeholder === placeholder) }

function clearSelect(select) {
  const empty = select['value-on-clear']
  select['onUpdate:modelValue']?.(empty)
  select.onChange?.(empty)
  select.onClear?.()
}

async function mount(models = [availableModel], original = null, image = sourceImage) {
  runtime.queries = []; runtime.submissions = []; runtime.messages = []
  runtime.route = { name: 'Identification', query: original === null ? {} : { task: '1' } }
  runtime.render = async () => new Blob(['png'])
  runtime.get = async (url, config) => {
    if (url === '/models/list') {
      runtime.queries.push(config.params)
      return { items: models, total: models.length, page: 1, pageSize: 100, can_manage: false }
    }
    if (url === '/images') {
      return { items: [image], total: 1, page: 1, pageSize: 100, totalPages: 1 }
    }
    if (original !== null) {
      if (url === '/tasks/1') return original.task
      if (url === '/images/1') return sourceImage
      if (url === '/identification-results/legacy-result') return original.result
    }
    if (url === '/identification-results/queued-result/vector') return runtime.vector(config)
    if (url.endsWith('/render')) return runtime.render()
    if (url.startsWith('/identification-results/')) return runtime.result()
    throw new Error(`Unexpected GET ${url}`)
  }
  runtime.post = async (url, data) => {
    assert.equal(url, '/identification-results')
    runtime.submissions.push(data)
    return { result_id: 'queued-result', status: 'PROCESSING' }
  }
  const root = { children: [] }
  const app = renderer.createApp(Page)
  const pinia = createPinia()
  app.use(pinia)
  if (original !== null) {
    useUsersStore(pinia).startSession({ token: 'token', userInfo: { id: 1, username: '测试用户', telNum: '13800000000' } }, 0)
  }
  app.component('RouterLink', defineComponent({ setup(_, { attrs, slots }) {
    return () => h('router-link-adapter', attrs, slots.default())
  } }))
  for (const name of ['el-card', 'el-button', 'el-select', 'el-option', 'el-checkbox', 'el-checkbox-group', 'el-slider']) {
    app.component(name, defineComponent({ setup(_, { attrs, slots }) {
      return () => h(name, attrs, [slots.header ? slots.header() : [], slots.default ? slots.default() : [], slots.footer ? slots.footer() : []])
    } }))
  }
  app.mount(root)
  await flush()
  return {
    app, root, pinia,
    async select() {
      const selects = nodes(root).filter(node => node.tag === 'el-select')
      selects[0].onChange(1); selects[1].onChange(10)
      await flush()
    },
  }
}
test.after(async () => { await server.close(); delete globalThis.__identificationPage })

test('旧识别任务通过历史打开保存结果，同号系统模型保持未选中', async () => {
  const resultId = 'legacy-result'
  const original = {
    task: {
      id: 1, kind: 'identification', status: 'SUCCEEDED', phase: 'SUCCEEDED', title: '测试影像',
      created_at: '2026-10-01T08:00:00Z', updated_at: '2026-10-01T08:00:00Z', revision: 1,
      periods: null, queue_position: null, wait_reason: null, failure_reason: null,
      retry_unavailable_reason: null, legacy_unverified: true, attempts: [],
      target: { kind: 'identification', id: resultId, image_id: 1, model_id: null, model_name: '旧个人模型' },
    },
    result: {
      result_id: resultId, status: 'SUCCEEDED', source_image_id: 1, source_model_id: null,
      image_content_sha256: 'a'.repeat(64),
      source: { image: { id: 1 }, model: { id: availableModel.id, name: '旧个人模型' } },
    },
  }
  const { app, root } = await mount([availableModel], original)
  try {
    const saved = nodes(root).find(node => node.tag === 'router-link-adapter' && textOf(node).trim() === '查看已保存结果')
    assert.deepEqual(saved?.to, { name: 'IdentificationHistory', query: { resultId } })
    assert.equal(selectFor(root, '请选择模型')['model-value'], null)
    assert.equal(identifyButton(root).disabled, true)
    assert.deepEqual(runtime.submissions, [])
  } finally { app.unmount() }
})

test('识别页刷新候选影像，保留已完成的结果且阻止再提交已删除影像', async () => {
  const { app, root, pinia, select } = await mount()
  const catalog = useImageCatalogStore(pinia)
  const get = runtime.get
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  let items = [{ ...sourceImage, image_name: '修改后的影像' }]
  runtime.get = async (url, config) => {
    if (url === '/images') {
      return { items, total: items.length, page: 1, pageSize: 100, totalPages: 1 }
    }
    return get(url, config)
  }
  try {
    await select()
    identifyButton(root).onClick()
    await flush()
    assert.ok(button(root, '清除结果'))
    catalog.notify(1, 'updated')
    await flush()
    let imageSelector = selectFor(root, '请选择影像')
    assert.equal(imageSelector['model-value'], 1)
    const options = nodes(imageSelector).filter(node => node.tag === 'el-option')
    assert.deepEqual(options.map(node => node.label), ['修改后的影像'])

    items = []
    catalog.notify(1, 'deleted')
    await flush()
    imageSelector = selectFor(root, '请选择影像')
    assert.equal(imageSelector['model-value'], null)
    assert.equal(selectFor(root, '请选择模型')['model-value'], 10)
    assert.equal(identifyButton(root).disabled, true)
    assert.ok(button(root, '清除结果'))
  } finally { app.unmount() }
})

test('旧影像首次核实后仅改名，识别页保留原选择和已办成果', async () => {
  const old = { ...sourceImage, content_version: null }
  const { app, root, pinia, select } = await mount([availableModel], null, old)
  const catalog = useImageCatalogStore(pinia)
  const get = runtime.get
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  try {
    await select()
    identifyButton(root).onClick()
    await flush()
    assert.ok(button(root, '清除结果'))

    const renamed = { ...old, image_name: '核实后的影像', content_version: 'first-known-v1' }
    runtime.get = async (url, config) => url === '/images'
      ? { items: [renamed], total: 1, page: 1, pageSize: 100, totalPages: 1 }
      : get(url, config)
    catalog.notify(old.id, 'updated')
    await flush()
    assert.equal(selectFor(root, '请选择影像')['model-value'], old.id)
    assert.ok(button(root, '清除结果'))
    assert.deepEqual(runtime.messages, [])
  } finally { app.unmount() }
})

test('目录更新后的列表未返回时不能选择旧影像或提交识别', async () => {
  const { app, root, pinia } = await mount()
  const catalog = useImageCatalogStore(pinia)
  const pending = Promise.withResolvers()
  const get = runtime.get
  runtime.get = (url, config) => url === '/images' ? pending.promise : get(url, config)
  try {
    selectFor(root, '请选择模型').onChange(10)
    catalog.notify(sourceImage.id, 'updated')
    await flush()

    const selector = selectFor(root, '请选择影像')
    assert.equal(selector.disabled, true)
    selector.onChange(sourceImage.id)
    await flush()
    assert.equal(selectFor(root, '请选择影像')['model-value'], null)
    assert.equal(identifyButton(root).disabled, true)

    const updated = { ...sourceImage, image_name: '新影像详情', bbox: [110, 20, 111, 21] }
    pending.resolve({ items: [updated], total: 1, page: 1, pageSize: 100, totalPages: 1 })
    await flush()
    const refreshed = selectFor(root, '请选择影像')
    assert.equal(refreshed.disabled, false)
    const options = nodes(refreshed).filter(node => node.tag === 'el-option')
    assert.deepEqual(options.map(node => node.label), [updated.image_name])
    refreshed.onChange(updated.id)
    await flush()
    assert.equal(identifyButton(root).disabled, false)
  } finally { app.unmount() }
})

test('地物识别页请求可调用生产模型目录，隐藏变化检测和不可调用模型', async () => {
  const context = await mount([
    availableModel,
    { ...availableModel, id: 11, model_name: '变化模型', model_type: 'change-detection', business_capabilities: ['land-cover'] },
    { ...availableModel, id: 12, model_name: '尚无生产版本的模型', production_version_id: null, version: null, business_capabilities: [] },
  ])
  try {
    assert.deepEqual(runtime.queries, [{ page: 1, pageSize: 100, modelType: 'land-cover', business: 'land-cover' }])
    const modelSelect = nodes(context.root).find(node => node.tag === 'el-select' && node.placeholder === '请选择模型')
    const options = nodes(modelSelect).filter(node => node.tag === 'el-option')
    assert.deepEqual(options.map(node => [node.label, node.value]), [['新登记的地物模型 · 1.0', 10]])
    assert.equal(identifyButton(context.root).disabled, true)
    await context.select()
    assert.equal(identifyButton(context.root).disabled, false)
  } finally { context.app.unmount() }
})

test('十个 land-cover 模型通过 Worker 后可同时出现在模型选择器', async () => {
  const names = [
    'DA-DLV3+', 'U-Net', 'UNetFormer', 'TransUNet', 'AFENet', 'DeepKANSeg',
    'WSSNet_Tiny', 'EMCAD', 'SelfReg-UNet', 'EfficientViM',
  ]
  const models = names.map((model_name, index) => ({
    ...availableModel, id: 20 + index, model_name,
    production_version_id: 40 + index,
    version: { ...availableModel.version, id: 40 + index, version: `1.${index}` },
  }))
  const context = await mount(models)
  try {
    const modelSelect = nodes(context.root).find(node => node.tag === 'el-select' && node.placeholder === '请选择模型')
    assert.deepEqual(
      nodes(modelSelect).filter(node => node.tag === 'el-option').map(node => node.label),
      names.map((name, index) => `${name} · 1.${index}`),
    )
  } finally { context.app.unmount() }
})

test('识别成功后可清空模型并重选，真正不在目录的模型仍有提示', async () => {
  const { app, root, select } = await mount([availableModel, { ...availableModel, id: 11, model_name: '第二个模型' }])
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  try {
    await select()
    identifyButton(root).onClick()
    await flush()
    assert.ok(button(root, '清除结果'))

    clearSelect(selectFor(root, '请选择模型'))
    await flush()
    assert.deepEqual(runtime.messages, [])
    assert.equal(selectFor(root, '请选择模型')['model-value'], null)
    assert.equal(selectFor(root, '请选择影像')['model-value'], 1)
    assert.equal(identifyButton(root).disabled, true)
    assert.equal(identifyButton(root).loading, false)
    assert.equal(button(root, '清除结果'), undefined)
    assert.ok(button(root, '识别历史'))

    selectFor(root, '请选择模型').onChange(999)
    await flush()
    assert.deepEqual(runtime.messages, ['列表里已找不到这个模型，请重新选择。'])
    assert.equal(identifyButton(root).disabled, true)

    selectFor(root, '请选择模型').onChange(11)
    await flush()
    assert.equal(identifyButton(root).disabled, false)
    identifyButton(root).onClick()
    await flush()
    assert.deepEqual(runtime.submissions, [{ image_id: 1, model_id: 10 }, { image_id: 1, model_id: 11 }])
    assert.ok(button(root, '清除结果'))

    runtime.messages.length = 0
    clearSelect(selectFor(root, '请选择影像'))
    await flush()
    assert.equal(selectFor(root, '请选择影像')['model-value'], null)
    assert.equal(selectFor(root, '请选择模型')['model-value'], 11)
    assert.equal(identifyButton(root).disabled, true)
    assert.equal(button(root, '清除结果'), undefined)
    assert.deepEqual(runtime.messages, [])
  } finally { app.unmount() }
})

test('渲染中清空模型会停止加载，重新选择后旧结果也不会回写', async () => {
  const { app, root, select } = await mount([availableModel, { ...availableModel, id: 11, model_name: '第二个模型' }])
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  let finishOldRender
  runtime.render = () => new Promise(resolve => { finishOldRender = resolve })
  try {
    await select()
    identifyButton(root).onClick()
    await flush()
    assert.equal(identifyButton(root).loading, true)
    assert.match(textOf(root), /正在加载结果/)

    clearSelect(selectFor(root, '请选择模型'))
    await flush()
    assert.deepEqual(runtime.messages, [])
    assert.equal(identifyButton(root).disabled, true)
    assert.equal(identifyButton(root).loading, false)
    assert.equal(nodes(root).some(node => node.role === 'status'), false)

    selectFor(root, '请选择模型').onChange(11)
    await flush()
    finishOldRender(new Blob(['obsolete']))
    await flush()
    assert.equal(selectFor(root, '请选择模型')['model-value'], 11)
    assert.equal(identifyButton(root).disabled, false)
    assert.equal(button(root, '清除结果'), undefined)
    assert.deepEqual(runtime.messages, [])
  } finally { app.unmount() }
})

test('排队时提示会自动开始，期间禁止重复提交', async () => {
  const context = await mount()
  runtime.result = async () => ({ result_id: 'queued-result', status: 'PROCESSING', task_status: 'QUEUED' })
  try {
    await context.select()
    identifyButton(context.root).onClick()
    await flush()
    assert.ok(textOf(context.root).includes('正在排队，轮到后会自动开始'))
    assert.equal(identifyButton(context.root).loading, true)
    assert.equal(identifyButton(context.root).disabled, true)
    assert.deepEqual(runtime.submissions, [{ image_id: 1, model_id: 10 }])
  } finally { context.app.unmount() }
})

test('识别页显示服务等待原因，恢复后继续原任务', async t => {
  const context = await mount()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const post = runtime.post
  runtime.post = async (...args) => ({
    ...await post(...args), task_status: 'QUEUED', wait_reason: 'WORKER_OFFLINE',
  })
  const steps = [
    ['QUEUED', 'QUEUED', /正在排队，轮到后会自动开始/],
    ['QUEUED', 'WORKER_OFFLINE', /推理服务尚未启动/],
    ['RUNNING', 'WORKER_UNRESPONSIVE', /推理服务暂时无响应/],
    ['RUNNING', 'VERIFYING', /正在核对原任务状态/],
    ['RUNNING', null, /正在识别/],
  ]
  let current = 0
  const snapshot = () => {
    const [task_status, wait_reason] = steps[current]
    return { result_id: 'queued-result', status: 'PROCESSING', task_status, wait_reason }
  }
  let finishFirstQuery
  runtime.result = () => new Promise(resolve => { finishFirstQuery = resolve })
  try {
    await context.select()
    identifyButton(context.root).onClick()
    await flush()
    assert.match(textOf(context.root), /推理服务尚未启动/)
    assert.equal(identifyButton(context.root).disabled, true)

    runtime.result = async () => snapshot()
    finishFirstQuery(snapshot())
    for (const [, , expected] of steps) {
      await flush()
      assert.match(textOf(context.root), expected)
      assert.equal(identifyButton(context.root).disabled, true)
      current += 1
      if (current < steps.length) t.mock.timers.tick(1000)
    }
    runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
    t.mock.timers.tick(1000)
    await flush()
    assert.ok(button(context.root, '清除结果'))
    assert.deepEqual(runtime.submissions, [{ image_id: 1, model_id: 10 }])
  } finally { context.app.unmount() }
})

test('推理失败后显示后端原因、停止加载，并可使用同一逻辑模型重新提交', async () => {
  const context = await mount()
  runtime.result = async () => ({ result_id: 'queued-result', status: 'FAILED', task_status: 'TIMEOUT', failure_detail: '推理任务超过时间限制' })
  try {
    await context.select()
    identifyButton(context.root).onClick()
    await flush()
    assert.deepEqual(runtime.messages, [])
    assert.equal(identifyButton(context.root).loading, false)
    assert.equal(identifyButton(context.root).disabled, false)
    assert.equal(nodes(context.root).some(node => node.role === 'status'), false)
    runtime.messages.length = 0
    assert.match(textOf(context.root), /推理任务超过时间限制/)

    runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
    identifyButton(context.root).onClick()
    await flush()
    assert.equal(runtime.submissions.length, 2)
    assert.doesNotMatch(textOf(context.root), /推理任务超过时间限制/)
  } finally { context.app.unmount() }
})

test('单期重试只重新打开已保存的分类图，取消或已提示的登录过期不重复报警', async () => {
  const context = await mount()
  const expired = new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', undefined, undefined, { status: 401 })
  markRequestErrorNotified(expired)
  const oldGet = runtime.get
  const renders = []
  const errors = [
    new AxiosError('Request failed with status code 409', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 409, data: { code: 409, message: '当前资源繁忙', data: { error_code: 'RESOURCE_BUSY', status: 'SUCCEEDED' } },
    }),
    new CanceledError(),
    expired,
  ]
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  runtime.get = async (url, config) => {
    if (!url.endsWith('/render')) return oldGet(url, config)
    renders.push(url)
    throw errors.shift()
  }
  try {
    await context.select()
    identifyButton(context.root).onClick()
    await flush()
    assert.match(textOf(context.root), /识别结果已保存。分类图暂时打不开，请稍后点“重试分类图”。/)
    assert.equal(runtime.submissions.length, 1)
    button(context.root, '重试分类图').onClick()
    await flush()
    assert.doesNotMatch(textOf(context.root), /网络连接|登录已过期/)
    assert.ok(button(context.root, '清除结果'))
    button(context.root, '重试分类图').onClick()
    await flush()
    assert.deepEqual(renders, Array(3).fill('/identification-results/queued-result/render'))
    assert.equal(runtime.submissions.length, 1)
    assert.deepEqual(runtime.messages, [])
    assert.doesNotMatch(textOf(context.root), /网络连接|登录已过期/)
  } finally { context.app.unmount() }
})

test('单期已提交的任务查询遇到服务器异常，继续查询沿用原任务', async () => {
  const context = await mount()
  runtime.result = async () => {
    throw new AxiosError('Request failed with status code 500', 'ERR_BAD_RESPONSE', undefined, undefined, {
      status: 500, data: { code: 500, message: '服务器出现问题，请联系开发人员', data: { error_code: 'INTERNAL_ERROR' } },
    })
  }
  try {
    await context.select()
    identifyButton(context.root).onClick()
    await flush()
    assert.match(textOf(context.root), /系统出现故障，请联系开发人员。识别任务已提交，暂时查不到最新进度.*继续查询.*无需重新提交/)
    assert.deepEqual(runtime.messages, [])
    runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
    button(context.root, '继续查询').onClick()
    await flush()
    assert.equal(runtime.submissions.length, 1)
    assert.ok(button(context.root, '清除结果'))
  } finally { context.app.unmount() }
})

test('单期结果已保存且查询时分类图正被使用，继续查询沿用原任务', async () => {
  const context = await mount()
  runtime.result = async () => {
    throw new AxiosError('Request failed with status code 409', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 409,
      data: {
        code: 409,
        message: '分类图正在使用中',
        data: { error_code: 'RESOURCE_BUSY', status: 'SUCCEEDED', retryable: true, auto_retry: false },
      },
    })
  }
  try {
    await context.select()
    identifyButton(context.root).onClick()
    await flush()
    assert.match(textOf(context.root), /识别结果已保存，分类图暂时打不开。请稍后点“继续查询”/)
    assert.deepEqual(runtime.messages, [])
    runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
    button(context.root, '继续查询').onClick()
    await flush()
    assert.equal(runtime.submissions.length, 1)
    assert.ok(button(context.root, '清除结果'))
    assert.doesNotMatch(textOf(context.root), /分类图暂时打不开/)
  } finally { context.app.unmount() }
})

test('识别成功后可选两种矢量格式，下载失败后提示原文并可重新导出', async () => {
  const context = await mount()
  const exportButton = () => nodes(context.root).find(node => node.tag === 'button' && /导出矢量|正在导出/.test(textOf(node)))
  const downloaded = []
  globalThis.document = { createElement: () => ({ click() { downloaded.push(this.download) } }) }
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  try {
    assert.equal(exportButton(), undefined)
    await context.select()
    identifyButton(context.root).onClick()
    await flush()

    const formatSelect = nodes(context.root).find(node => node.tag === 'select' && node['aria-label'] === '矢量格式')
    assert.ok(formatSelect)
    assert.deepEqual(nodes(formatSelect).filter(node => node.tag === 'option').map(node => textOf(node).trim()), ['GeoPackage', 'Shapefile ZIP'])
    let rejectDownload
    runtime.vector = config => {
      assert.equal(config.params.format, 'gpkg')
      assert.equal(config.responseType, 'blob')
      return new Promise((_, reject) => { rejectDownload = reject })
    }
    exportButton().onClick()
    await flush()
    assert.equal(exportButton().disabled, true)
    rejectDownload({
      isAxiosError: true,
      response: {
        status: 409,
        data: new Blob([JSON.stringify({ code: 409, message: '缺少原始结果栅格，无法导出矢量' })],
          { type: 'application/json' }),
      },
    })
    await flush()
    assert.match(textOf(context.root), /缺少原始结果栅格，无法导出矢量/)
    assert.equal(exportButton().disabled, false)

    formatSelect.onChange({ target: { value: 'shp' } })
    runtime.vector = async config => {
      assert.equal(config.params.format, 'shp')
      return vectorFile('shp')
    }
    exportButton().onClick()
    await flush()
    assert.deepEqual(downloaded, ['identification-queued-result.zip'])
    assert.doesNotMatch(textOf(context.root), /缺少原始结果栅格/)

    formatSelect.onChange({ target: { value: 'gpkg' } })
    runtime.vector = async config => {
      assert.equal(config.params.format, 'gpkg')
      return vectorFile('gpkg')
    }
    exportButton().onClick()
    await flush()
    assert.deepEqual(downloaded, ['identification-queued-result.zip', 'identification-queued-result.gpkg'])

    let finishStaleDownload
    let staleSignal
    runtime.vector = config => {
      staleSignal = config.signal
      return new Promise(resolve => { finishStaleDownload = resolve })
    }
    exportButton().onClick()
    await flush()
    nodes(context.root).find(node => node.tag === 'el-button' && textOf(node).trim() === '清除结果').onClick()
    await flush()
    assert.equal(exportButton(), undefined)
    assert.equal(staleSignal.aborted, true)
    finishStaleDownload(new Blob(['stale']))
    await flush()
    assert.equal(downloaded.length, 2)
  } finally {
    context.app.unmount()
    delete globalThis.document
  }
})
