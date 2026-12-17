/* eslint vue/one-component-per-file: "off" -- Component integration test with local UI stubs. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { setImmediate } from 'node:timers/promises'
import { createServer, transformWithEsbuild } from 'vite'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createRenderer, defineComponent, h, nextTick } from 'vue'

const runtime = { messages: [], selectors: [], create: null }
globalThis.__changePageErrors = runtime
const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  ssr: { noExternal: ['element-plus', 'vue-router'] },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true, hmr: false },
  plugins: [{
    name: 'change-page-errors', enforce: 'pre',
    resolveId(id) {
      if (id === 'element-plus' || id === 'vue-router') return `\0change-test:${id}`
    },
    async load(id) {
      if (id === '\0change-test:element-plus') return `export const ElMessage = {
        error(message) { globalThis.__changePageErrors.messages.push(message) }
      }`
      if (id === '\0change-test:vue-router') return 'export const useRouter = () => ({ push() {} })'
      if (id.endsWith('/stores/users.ts')) return 'export const useUsersStore = () => ({ userInfo: { id: 7 } })'
      if (id.endsWith('/api/model.ts')) return `export const getModelList = async ({ page, pageSize }) => ({
        items: [{ id: 10, model_name: '地物模型', model_type: 'land-cover', business_capabilities: ['land-cover'],
          production_version_id: 1, version: { id: 1, status: 'AVAILABLE', version: 'v1' } }],
        total: 1, page, pageSize, can_manage: false
      })`
      if (id.endsWith('/api/identificationResults.ts')) return 'export const calculateIdentificationResultAreas = async () => { throw new Error("unexpected area request") }'
      if (id.endsWith('/utils/request.ts')) return `
        export default {
          post(url, payload) {
            if (url === '/change-results') return globalThis.__changePageErrors.create(payload)
            throw new Error('Unexpected POST: ' + url)
          },
          get(url, config) {
            if (url === '/change-results/history/181/vector') return globalThis.__changePageErrors.vector(config)
            throw new Error('Unexpected GET: ' + url)
          },
        }
      `
      if (id.endsWith('/ImageSelectionTable.vue')) return `import { defineComponent, h } from 'vue';
        export default defineComponent({ emits: ['select'], setup(_, { emit }) {
          globalThis.__changePageErrors.selectors.push(image => emit('select', image))
          return () => h('div')
        } })`
      if (['/ChangeReportPreview.vue', '/ChangeResultVisualization.vue'].some(name => id.endsWith(name))) {
        return 'export default { render() { return null } }'
      }
      if (id.endsWith('.vue')) {
        const { descriptor } = parse(await readFile(id, 'utf8'))
        return (await transformWithEsbuild(
          compileScript(descriptor, { id: 'change-page-errors', inlineTemplate: true }).content,
          id + '.ts', { loader: 'ts' },
        )).code
      }
    },
  }],
})
const { default: Page } = await server.ssrLoadModule('/src/views/change/index.vue')
const renderer = createRenderer({
  createElement: tag => ({ tag, children: [] }),
  createText: text => ({ text }), createComment: text => ({ text }),
  setText: (node, text) => { node.text = text },
  setElementText: (node, text) => { node.text = text },
  parentNode: node => node.parent,
  nextSibling: node => node.parent.children[node.parent.children.indexOf(node) + 1] || null,
  patchProp: (node, key, previous, value) => { node[key] = value },
  insert(node, parent, anchor = null) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = parent
    const index = anchor === null ? parent.children.length : parent.children.indexOf(anchor)
    parent.children.splice(index, 0, node)
  },
  remove(node) { node.parent.children.splice(node.parent.children.indexOf(node), 1) },
})
function nodes(node) {
  return [node, ...(node.children || []).flatMap(nodes)]
}
async function flush() {
  await setImmediate()
  await nextTick()
}
async function mount(create) {
  runtime.messages.length = 0
  runtime.selectors.length = 0
  runtime.create = create
  const root = { children: [] }
  const app = renderer.createApp(Page)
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

test('提交超时进入结果确认阶段，不误报任务失败', async () => {
  const context = await mount(async () => {
    throw { isAxiosError: true, code: 'ECONNABORTED', message: 'timeout' }
  })
  try {
    await context.detect()
    assert.ok(nodes(context.root).some(node => node.text === '正在确认服务端执行结果'))
    assert.deepEqual(runtime.messages, [])
    const cards = nodes(context.root).filter(node => node.class === 'status-card')
    assert.equal(cards.length, 2)
    assert.ok(cards.every(card => card.loading === true), '结果未确定时仍保留等待状态')
  } finally { context.app.unmount() }
})

test('换图后忽略旧请求的迟到失败，不弹出过期提示', async () => {
  const pending = Promise.withResolvers()
  const context = await mount(() => pending.promise)
  try {
    await context.detect()
    runtime.selectors[1]({ id: 3, image_name: '新的变化后' })
    await flush()
    pending.reject(unavailable())
    await flush()
    assert.deepEqual(runtime.messages, [])
    assert.equal(nodes(context.root).some(node => node.text === reason), false)
  } finally { context.app.unmount() }
})
