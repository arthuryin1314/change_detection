/* eslint vue/one-component-per-file: "off" -- UI adapter stubs; feature components remain real. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { setImmediate } from 'node:timers/promises'
import { createServer, transformWithEsbuild } from 'vite'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createRenderer, defineComponent, h, inject, nextTick, provide } from 'vue'

const runtime = { queries: [], updates: [], messages: [], admin: false, list: null, save: null }
globalThis.__modelCatalogTest = runtime
const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  ssr: { noExternal: ['element-plus'] },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true, hmr: false },
  plugins: [{
    name: 'model-catalog-test', enforce: 'pre',
    resolveId(id) { if (id === 'element-plus') return '\0catalog-ui' },
    async load(id) {
      if (id === '\0catalog-ui') return `export const ElMessage = {
        success(message) { globalThis.__modelCatalogTest.messages.push(message) }, warning() {}
      }; export const ElMessageBox = { confirm() { throw new Error('unexpected delete') } }`
      if (id.endsWith('/api/model.ts')) return `
        export const getModelList = params => globalThis.__modelCatalogTest.list(params)
        export const updateModel = (id, data) => globalThis.__modelCatalogTest.save(id, data)
        export const uploadModel = () => { throw new Error('unexpected upload') }
        export const deleteModel = () => { throw new Error('unexpected delete') }
      `
      if (id.endsWith('.vue')) {
        const { descriptor } = parse(await readFile(id, 'utf8'))
        return (await transformWithEsbuild(
          compileScript(descriptor, { id: 'catalog-test', inlineTemplate: true }).content,
          id + '.ts', { loader: 'ts' },
        )).code
      }
    },
  }],
})
const { default: Page } = await server.ssrLoadModule('/src/views/modelDatabase/index.vue')
const renderer = createRenderer({
  createElement: tag => ({ tag, children: [] }),
  createText: text => ({ text }), createComment: text => ({ text }),
  setText: (node, text) => { node.text = text }, setElementText: (node, text) => { node.text = text },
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
const catalogRows = [
  { id: 15, model_name: '土地 A', model_type: 'land-cover', description: '土地分类', tags: ['RGB'],
    production_version_id: 20, updated_at: '2026-10-24T10:00:00Z', business_capabilities: [],
    version: { id: 20, version: 'v1', status: 'AVAILABLE', framework: 'PyTorch', input_description: '单幅 RGB GeoTIFF',
      input_bands: [1, 2, 3], resource_requirements: { cpu_cores: 2, memory_mb: 4096, gpu_count: 1 } } },
  { id: 16, model_name: '变化 B', model_type: 'change-detection', description: null, tags: [],
    production_version_id: null, updated_at: '2026-10-24T10:00:00Z', business_capabilities: [], version: null },
]
function nodes(node) { return [node, ...(node.children || []).flatMap(nodes)] }
function textOf(node) { return (node.text || '') + (node.children || []).map(textOf).join('') }
async function flush() { await setImmediate(); await nextTick() }
function button(root, label) { return nodes(root).find(node => node.tag === 'el-button' && textOf(node).trim() === label) }

async function mount(admin = false) {
  runtime.queries = []; runtime.updates = []; runtime.messages = []; runtime.admin = admin
  runtime.list = async params => {
    runtime.queries.push(params)
    const items = catalogRows.filter(row => (!params.modelType || row.model_type === params.modelType)
      && (!params.keyword || row.model_name.includes(params.keyword)))
    return { items: structuredClone(items), total: items.length, page: params.page, pageSize: params.pageSize, can_manage: runtime.admin }
  }
  runtime.save = async (id, payload) => { runtime.updates.push({ id, payload }) }
  const root = { children: [] }
  const app = renderer.createApp(Page)
  for (const name of ['el-card', 'el-button', 'el-input', 'el-select', 'el-option', 'el-tag', 'el-pagination', 'el-form', 'el-form-item', 'el-alert', 'el-empty']) {
    app.component(name, defineComponent({ setup(_, { attrs, slots }) {
      return () => h(name, attrs, [slots.header ? slots.header() : [], slots.default ? slots.default() : [], slots.footer ? slots.footer() : []])
    } }))
  }
  app.component('ElDialog', defineComponent({ props: { modelValue: Boolean }, setup(props, { slots }) {
    return () => props.modelValue ? h('el-dialog', [slots.default(), slots.footer ? slots.footer() : []]) : null
  } }))
  app.component('ElTable', defineComponent({ props: { data: { type: Array, required: true } }, setup(props, { slots }) {
    provide('catalogRows', () => props.data)
    return () => h('el-table', slots.default())
  } }))
  app.component('ElTableColumn', defineComponent({ props: { prop: { type: String, default: undefined }, label: { type: String, required: true } }, setup(props, { slots }) {
    const rows = inject('catalogRows')
    return () => h('el-table-column', rows().map(row => h('cell', slots.default ? slots.default({ row }) : String(row[props.prop]))))
  } }))
  app.directive('loading', {
    mounted(node, binding) { node.loading = binding.value },
    updated(node, binding) { node.loading = binding.value },
  })
  app.mount(root)
  await flush()
  return { app, root }
}
test.after(async () => { await server.close(); delete globalThis.__modelCatalogTest })

test('普通用户看到动态系统目录，不显示编辑、删除或上传入口', async () => {
  const { app, root } = await mount()
  try {
    assert.ok(textOf(root).includes('土地 A'))
    assert.ok(textOf(root).includes('变化 B'))
    assert.equal(button(root, '上传模型') === undefined, true)
    assert.equal(button(root, '编辑') === undefined, true)
    assert.equal(button(root, '删除') === undefined, true)
  } finally { app.unmount() }
})

test('管理员仅编辑名称、描述和标签，保存成功后刷新目录', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '编辑').onClick()
    await flush()
    const dialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.equal(dialog !== undefined, true)
    const inputs = nodes(dialog).filter(node => node.tag === 'el-input')
    assert.equal(inputs.length, 3)
    inputs[0]['onUpdate:modelValue']('新模型名称')
    inputs[1]['onUpdate:modelValue']('新的描述')
    inputs[2]['onUpdate:modelValue']('生产, RGB')
    button(root, '保存').onClick()
    await flush()
    assert.deepEqual(runtime.updates, [{ id: 15, payload: { model_name: '新模型名称', description: '新的描述', tags: ['生产', 'RGB'] } }])
    assert.equal(runtime.queries.length, 2)
    assert.equal(nodes(root).some(node => node.tag === 'el-dialog'), false)
    assert.deepEqual(runtime.messages, ['目录信息已更新'])
  } finally { app.unmount() }
})

test('切换类型和搜索会请求服务端筛选，并将分页重置为第一页', async () => {
  const { app, root } = await mount()
  try {
    nodes(root).find(node => node.tag === 'el-pagination').onCurrentChange(3)
    await flush()
    const filter = nodes(root).find(node => node.tag === 'el-select')
    filter['onUpdate:modelValue']('change-detection')
    await flush()
    assert.deepEqual(runtime.queries.at(-1), { page: 1, pageSize: 10, keyword: '', modelType: 'change-detection' })
    assert.ok(!textOf(root).includes('土地 A'))
    assert.ok(textOf(root).includes('变化 B'))
    filter['onUpdate:modelValue']('')
    await flush()
    const search = nodes(root).find(node => node.tag === 'el-input')
    search['onUpdate:modelValue']('土地')
    button(root, '搜索').onClick()
    await flush()
    assert.deepEqual(runtime.queries.at(-1), { page: 1, pageSize: 10, keyword: '土地' })
    assert.ok(textOf(root).includes('土地 A'))
    assert.ok(!textOf(root).includes('变化 B'))
  } finally { app.unmount() }
})

test('保存失败保留表单并恢复按钮，可以修改后再次保存', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '编辑').onClick()
    await flush()
    runtime.save = async () => { throw new Error('权限已被撤销') }
    button(root, '保存').onClick()
    await flush()
    assert.ok(textOf(root).includes('权限已被撤销'))
    assert.equal(button(root, '保存').disabled, false)
    assert.equal(button(root, '保存').loading, false)
    assert.equal(runtime.queries.length, 1)
    runtime.save = async () => {}
    button(root, '保存').onClick()
    await flush()
    assert.equal(nodes(root).some(node => node.tag === 'el-dialog'), false)
    assert.equal(runtime.queries.length, 2)
  } finally { app.unmount() }
})

test('筛选失败不保留旧目录，重试成功后恢复展示', async () => {
  const { app, root } = await mount(true)
  try {
    const list = runtime.list
    runtime.list = async () => { throw new Error('目录查询失败') }
    button(root, '搜索').onClick()
    await flush()
    assert.ok(textOf(root).includes('目录查询失败'))
    assert.ok(!textOf(root).includes('土地 A'))
    assert.equal(nodes(root).some(node => node.loading === true), false)
    runtime.list = list
    button(root, '重试').onClick()
    await flush()
    assert.ok(textOf(root).includes('土地 A'))
  } finally { app.unmount() }
})
