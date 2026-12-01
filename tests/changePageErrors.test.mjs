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
      if (id.endsWith('/api/model.ts')) return `export const getModelList = async () => ({
        items: [{ id: 10, model_name: '地物模型', model_type: 'land-cover', business_capabilities: ['land-cover'], framework: 'PyTorch' }], total: 1
      })`
      if (id.endsWith('/api/identificationResults.ts')) return 'export const calculateIdentificationResultAreas = async () => { throw new Error("unexpected area request") }'
      if (id.endsWith('/api/changeResults.ts')) return `
        export const createChangeResult = payload => globalThis.__changePageErrors.create(payload)
        export const retryChangeResult = () => { throw new Error('unexpected retry') }
        export const getChangeResult = () => { throw new Error('unexpected poll') }
      `
      if (id.endsWith('/ImageSelectionTable.vue')) return `import { defineComponent, h } from 'vue';
        export default defineComponent({ emits: ['select'], setup(_, { emit }) {
          globalThis.__changePageErrors.selectors.push(image => emit('select', image))
          return () => h('div')
        } })`
      if (['/ChangeReportPreview.vue', '/ChangeResultVisualization.vue', '/ChangeMatrixSummary.vue'].some(name => id.endsWith(name))) {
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
  for (const name of ['el-button', 'el-select', 'el-option']) {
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
  runtime.selectors[0]({ id: 1, image_name: '变化前' })
  runtime.selectors[1]({ id: 2, image_name: '变化后' })
  await flush()
  return {
    app, root,
    async detect() {
      const matrix = nodes(root).find(node => node.class === 'matrix-panel')
      const button = nodes(matrix).find(node => node.tag === 'el-button' && node.type === 'primary')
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
