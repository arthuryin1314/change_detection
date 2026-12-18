/* eslint vue/one-component-per-file: "off" -- UI adapter stubs; feature components remain real. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { setImmediate } from 'node:timers/promises'
import { createServer, transformWithEsbuild } from 'vite'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createRenderer, defineComponent, h, inject, nextTick, provide } from 'vue'

const runtime = { queries: [], updates: [], uploads: [], messages: [], admin: false, list: null, save: null, upload: null }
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
        success(message) { globalThis.__modelCatalogTest.messages.push(message) },
        warning(message) { globalThis.__modelCatalogTest.messages.push(message) }
      }; export const ElMessageBox = { confirm(...args) { return globalThis.__modelCatalogTest.confirm(...args) } }`
      if (id.endsWith('/utils/http/request.ts')) return `
        export default {
          get: (url, config) => url === '/models/list' ? globalThis.__modelCatalogTest.list(config.params)
            : globalThis.__modelCatalogTest.versions(url),
          put: (url, data) => globalThis.__modelCatalogTest.save(Number(url.split('/').at(-1)), data),
          delete: url => globalThis.__modelCatalogTest.remove(Number(url.split('/').at(-1))),
          post: (url, data, config) => url.endsWith('/retry') ? globalThis.__modelCatalogTest.retry(url)
            : (url.endsWith('/production') || url.endsWith('/offline')) ? globalThis.__modelCatalogTest.manage(url)
            : globalThis.__modelCatalogTest.upload(url, data, config),
        }
      `
      if (id.endsWith('.vue')) {
        const { descriptor } = parse(await readFile(id, 'utf8'))
        return (await transformWithEsbuild(
          compileScript(descriptor, {
            id: 'catalog-test',
            inlineTemplate: true,
            // The in-memory renderer uses individual nodes for static content as well.
            templateOptions: { compilerOptions: { hoistStatic: false } },
          }).content,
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
    production_version_id: 22, updated_at: '2026-10-24T10:00:00Z', business_capabilities: ['binary-change'],
    version: { id: 22, version: 'v2', status: 'AVAILABLE', framework: 'PyTorch', input_description: '双时相 RGB GeoTIFF',
      input_bands: [1, 2, 3], resource_requirements: { cpu_cores: 2, memory_mb: 4096, gpu_count: 1 } } },
]
function nodes(node) { return [node, ...(node.children || []).flatMap(nodes)] }
function textOf(node) { return (node.text || '') + (node.children || []).map(textOf).join('') }
async function flush() { await setImmediate(); await nextTick() }
function button(root, label) {
  return nodes(root).find(node => ['el-button', 'button'].includes(node.tag) && textOf(node).trim() === label)
}

function mockNavigator(context, navigator) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navigator })
  context.after(() => {
    if (original === undefined) delete globalThis.navigator
    else Object.defineProperty(globalThis, 'navigator', original)
  })
}

async function mount(admin = false) {
  runtime.queries = []; runtime.updates = []; runtime.uploads = []; runtime.messages = []; runtime.admin = admin
  runtime.list = async params => {
    runtime.queries.push(params)
    const items = catalogRows.filter(row => (!params.modelType || row.model_type === params.modelType)
      && (!params.keyword || row.model_name.includes(params.keyword)))
    return { items: structuredClone(items), total: items.length, page: params.page, pageSize: params.pageSize, can_manage: runtime.admin }
  }
  runtime.save = async (id, payload) => { runtime.updates.push({ id, payload }) }
  runtime.deletes = []; runtime.confirmations = []
  runtime.confirm = async (...args) => { runtime.confirmations.push(args) }
  runtime.remove = async id => { runtime.deletes.push(id); return { cleanup_pending: false } }
  runtime.versions = async url => url.endsWith('/diagnostics') ? {
    version_id: 20, version: 'v1', status: 'VALIDATION_FAILED', image_digest: null,
    identity: { package_sha256: 'private-hash' },
    attempts: [{ id: 1, stage: 'FAILED', image_digest: 'private-image', logs: 'private stack',
      failure: { code: 'TIMEOUT', message: '验证超时' }, result: null, started_at: '2026-10-25', finished_at: '2026-10-25' }],
  } : { production_version_id: 20, items: [{ ...catalogRows[0].version, status: 'VALIDATION_FAILED' }] }
  runtime.retry = async () => ({ status: 'UPLOADING' })
  runtime.upload = async (url, payload, config) => {
    runtime.uploads.push({ url, payload, config })
    return { model_id: 17, version_id: 21, version: 'v2', status: 'UPLOADING' }
  }
  const root = { children: [] }
  const app = renderer.createApp(Page)
  for (const name of ['el-card', 'el-button', 'el-input', 'el-select', 'el-option', 'el-tag', 'el-pagination', 'el-form', 'el-form-item', 'el-alert', 'el-empty']) {
    app.component(name, defineComponent({ setup(_, { attrs, slots }) {
      return () => h(name, attrs, [slots.header ? slots.header() : [], slots.default ? slots.default() : [], slots.footer ? slots.footer() : []])
    } }))
  }
  app.component('ElDialog', defineComponent({ props: { modelValue: Boolean }, emits: ['update:modelValue'], setup(props, { attrs, emit, slots }) {
    return () => props.modelValue ? h('el-dialog', {
      ...attrs,
      'onUpdate:modelValue': value => emit('update:modelValue', value),
    }, [slots.default(), slots.footer ? slots.footer() : []]) : null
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

test('删除需确认；取消不发请求，成功删除后刷新目录', async () => {
  const { app, root } = await mount(true)
  try {
    runtime.confirm = async () => { throw 'cancel' }
    button(root, '删除模型').onClick()
    await flush()
    assert.deepEqual(runtime.deletes, [])
    assert.equal(button(root, '删除模型').disabled, false)
    runtime.confirm = async message => { runtime.confirmations.push(message) }
    button(root, '删除模型').onClick()
    await flush()
    assert.match(runtime.confirmations[0], /土地 A/)
    assert.match(runtime.confirmations[0], /全部版本.*永久删除/)
    assert.deepEqual(runtime.deletes, [15])
    assert.deepEqual(runtime.messages, ['模型及全部版本已删除'])
    assert.equal(runtime.queries.length, 2)
  } finally { app.unmount() }
})

test('删除中阻止重复请求；409 展示原因并恢复按钮，允许重试', async () => {
  const { app, root } = await mount(true)
  try {
    let rejectDelete
    runtime.remove = id => {
      runtime.deletes.push(id)
      return new Promise((_, reject) => { rejectDelete = reject })
    }
    button(root, '删除模型').onClick()
    await flush()
    assert.equal(button(root, '删除模型').disabled, true)
    button(root, '删除模型').onClick()
    await flush()
    assert.deepEqual(runtime.deletes, [15])
    rejectDelete({ isAxiosError: true, response: { status: 409, data: { detail: '模型仍在构建中' } } })
    await flush()
    assert.ok(textOf(root).includes('模型仍在构建中'))
    assert.equal(button(root, '删除模型').loading, false)
    assert.equal(button(root, '删除模型').disabled, false)
    assert.equal(runtime.queries.length, 1)
    runtime.remove = async () => ({ cleanup_pending: true })
    button(root, '删除模型').onClick()
    await flush()
    assert.match(runtime.messages[0], /部分文件清理失败/)
    assert.equal(runtime.queries.length, 2)
  } finally { app.unmount() }
})

test('删除受引用模型时按版本显示匿名分组、记录数与任务状态，关闭后清除明细', async () => {
  const { app, root } = await mount(true)
  try {
    runtime.remove = async id => {
      runtime.deletes.push(id)
      throw {
        isAxiosError: true,
        response: { status: 409, data: {
          code: 409, message: '模型仍被历史结果引用', data: {
            error_code: 'MODEL_DELETE_REFERENCED',
            versions: [
              { version_id: 20, version: 'v1', accounts: [
                { scope: 'self', records: [
                  { record_type: 'identification_history', count: 3 },
                ] },
                { scope: 'ordinary_users', records: [
                  { record_type: 'classification_comparison_history', count: 2 },
                  { record_type: 'classification_comparison_task', count: 1, status: 'PROCESSING' },
                  { record_type: 'identification_task', count: 2, status: 'QUEUED' },
                  { record_type: 'identification_task', count: 1, status: 'RUNNING' },
                ] },
              ], system_records: [] },
              { version_id: 21, version: 'v2', accounts: [
                { scope: 'other_admins', records: [
                  { record_type: 'identification_cleanup_pending', count: 1 },
                ] },
              ], system_records: [
                { record_type: 'version_processing', count: 1 },
              ] },
            ],
          },
        } },
      }
    }
    button(root, '删除模型').onClick()
    await flush()
    const dialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.ok(dialog, '引用详情应在删除受阻弹窗中显示')
    assert.match(dialog.title, /土地 A/)
    assert.match(textOf(dialog), /模型仍被历史结果引用/)
    const versions = nodes(dialog).filter(node => node.tag === 'section').map(textOf)
    assert.equal(versions.length, 2)
    assert.match(versions[0], /版本 v1.*你.*地物识别历史[：\s]*3 条/)
    assert.match(versions[0], /普通用户合计.*地物分类对比历史[：\s]*2 条/)
    assert.match(versions[0], /地物分类对比任务（处理中）：1 条/)
    assert.match(versions[0], /地物识别任务（排队中）：2 条.*地物识别任务（运行中）：1 条/)
    assert.doesNotMatch(versions[0], /其他管理员合计/)
    assert.match(versions[1], /版本 v2.*其他管理员合计.*地物识别任务待收尾（尚未完成清理）[：\s]*1 条/)
    assert.match(versions[1], /版本处理中[：\s]*1 条/)
    assert.doesNotMatch(versions.join(' '), /undefined/)
    assert.deepEqual(runtime.deletes, [15])
    assert.deepEqual(runtime.messages, [])

    button(dialog, '关闭').onClick()
    await flush()
    runtime.remove = async id => {
      runtime.deletes.push(id)
      return { cleanup_pending: false }
    }
    button(root, '删除模型').onClick()
    await flush()
    assert.deepEqual(runtime.deletes, [15, 15])
    assert.deepEqual(runtime.messages, ['模型及全部版本已删除'])
    assert.equal(nodes(root).some(node => node.tag === 'el-dialog'), false)

    runtime.remove = async id => {
      runtime.deletes.push(id)
      throw {
        isAxiosError: true,
        response: { status: 409, data: {
          code: 409, message: '变化 B 仍被历史结果引用', data: {
            error_code: 'MODEL_DELETE_REFERENCED',
            versions: [{ version_id: 22, version: 'v2', accounts: [
              { scope: 'self', records: [{ record_type: 'binary_change_history', count: 1 }] },
            ], system_records: [] }],
          },
        } },
      }
    }
    const otherModel = nodes(root).filter(node => node.tag === 'el-button' && textOf(node).trim() === '删除模型')[1]
    otherModel.onClick()
    await flush()
    const binaryDialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.match(binaryDialog.title, /变化 B/)
    assert.match(textOf(binaryDialog), /版本 v2.*你.*二值变化检测历史：1 条/)
    assert.doesNotMatch(textOf(binaryDialog), /普通用户合计|其他管理员合计|待收尾/)
    assert.deepEqual(runtime.deletes, [15, 15, 16])
  } finally { app.unmount() }
})

test('删除时管理员权限撤销会隐藏管理入口并保留错误原因', async () => {
  const { app, root } = await mount(true)
  try {
    runtime.admin = false
    runtime.remove = async () => { throw { isAxiosError: true, response: { status: 403, data: { detail: '管理员权限已撤销' } } } }
    button(root, '删除模型').onClick()
    await flush()
    assert.ok(textOf(root).includes('管理员权限已撤销'))
    assert.equal(button(root, '删除模型'), undefined)
    assert.equal(button(root, '编辑'), undefined)
  } finally { app.unmount() }
})

test('删除当前页最后一个模型后退回上一页', async () => {
  const { app, root } = await mount(true)
  try {
    runtime.list = async params => {
      runtime.queries.push(params)
      return { items: [catalogRows[1]], total: 11, can_manage: true }
    }
    nodes(root).find(node => node.tag === 'el-pagination').onCurrentChange(2)
    await flush()
    button(root, '删除模型').onClick()
    await flush()
    assert.equal(runtime.queries.at(-1).page, 1)
  } finally { app.unmount() }
})

test('普通用户看到动态系统目录，不显示编辑、删除或上传入口', async () => {
  const { app, root } = await mount()
  try {
    assert.ok(textOf(root).includes('土地 A'))
    assert.ok(textOf(root).includes('变化 B'))
    assert.equal(button(root, '上传模型') === undefined, true)
    assert.equal(button(root, '追加版本') === undefined, true)
    assert.equal(button(root, '编辑') === undefined, true)
    assert.equal(button(root, '删除模型') === undefined, true)
  } finally { app.unmount() }
})

test('可用的二值模型在模型目录显示可用于二值变化检测', async () => {
  const { app, root } = await mount()
  try {
    const capabilities = nodes(root).filter(node => node.tag === 'cell').map(node => textOf(node).trim())
    assert.ok(capabilities.includes('可用于二值变化检测'))
    assert.equal(capabilities.filter(value => value === '暂不可调用').length, 1)
  } finally { app.unmount() }
})

test('管理员上传新模型包，提交文件与目录信息并在完成后刷新目录', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '上传模型').onClick()
    await flush()
    nodes(root).find(node => node['aria-label'] === '模型名称')['onUpdate:modelValue']('上传模型 C')
    const file = new File(['zip'], 'model.zip', { type: 'application/zip' })
    nodes(root).find(node => node.tag === 'input' && node.type === 'file').onChange({ target: { files: [file] } })
    button(root, '开始上传').onClick()
    await flush()
    assert.equal(runtime.uploads.length, 1)
    const { url, payload, config } = runtime.uploads[0]
    assert.equal(url, '/models/upload')
    assert.equal(payload.get('model_name'), '上传模型 C')
    assert.equal(payload.get('file').name, 'model.zip')
    assert.equal(payload.has('model_id'), false)
    assert.equal(config.timeout, 600_000)
    assert.equal(runtime.queries.length, 2)
    assert.ok(textOf(root).includes('上传完成'))
    assert.ok(textOf(root).includes('后台 Worker'))
    assert.equal(nodes(root).some(node => node.loading === true), false)
  } finally { app.unmount() }
})

test('两种上传入口的打包说明默认收起、可互斥展开，已选文件仍可上传', async () => {
  for (const entry of ['上传模型', '追加版本']) {
    const { app, root } = await mount(true)
    try {
      button(root, entry).onClick()
      await flush()
      if (entry === '上传模型') {
        nodes(root).find(node => node['aria-label'] === '模型名称')['onUpdate:modelValue']('模型 C')
      }
      const file = new File(['zip'], 'model.zip', { type: 'application/zip' })
      nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件').onChange({ target: { files: [file] } })

      const guide = button(root, '打包说明')
      assert.ok(guide)
      assert.equal(guide['aria-expanded'], false)
      guide.onClick()
      await flush()
      assert.equal(guide['aria-expanded'], true)
      const agent = button(root, '使用 Agent 打包')
      const manual = button(root, '手工打包')
      assert.ok(agent && manual)
      assert.equal(agent['aria-expanded'], false)
      assert.equal(manual['aria-expanded'], false)
      assert.equal(button(root, '复制提示词'), undefined)
      assert.ok(!textOf(root).includes('第一步：新建一个打包文件夹'))

      agent.onClick()
      await flush()
      assert.equal(agent['aria-expanded'], true)
      assert.equal(manual['aria-expanded'], false)
      assert.ok(button(root, '复制提示词'))
      manual.onClick()
      await flush()
      assert.equal(agent['aria-expanded'], false)
      assert.equal(manual['aria-expanded'], true)
      assert.equal(button(root, '复制提示词'), undefined)
      assert.ok(textOf(root).includes('第一步：新建一个打包文件夹'))
      agent.onClick()
      await flush()
      assert.equal(agent['aria-expanded'], true)
      assert.equal(manual['aria-expanded'], false)
      agent.onClick()
      await flush()
      assert.equal(agent['aria-expanded'], false)
      assert.equal(manual['aria-expanded'], false)

      guide.onClick()
      await flush()
      assert.equal(guide['aria-expanded'], false)
      assert.ok(!textOf(root).includes('手工打包'))

      button(root, '开始上传').onClick()
      await flush()
      assert.equal(runtime.uploads[0].payload.get('file').name, 'model.zip')
    } finally { app.unmount() }
  }
})

test('两种上传入口都把显示的完整 Agent 提示词复制到剪贴板', async context => {
  const clipboard = []
  mockNavigator(context, { clipboard: { async writeText(text) { clipboard.push(text) } } })
  for (const entry of ['上传模型', '追加版本']) {
    const { app, root } = await mount(true)
    try {
      button(root, entry).onClick()
      await flush()
      button(root, '打包说明').onClick()
      await flush()
      button(root, '使用 Agent 打包').onClick()
      await flush()
      const copy = button(root, '复制提示词')
      assert.ok(copy)
      const prompt = nodes(root).find(node => node['aria-label'] === 'Agent 提示词')
      assert.ok(prompt.value)
      copy.onClick()
      await flush()
      assert.equal(clipboard.at(-1), prompt.value)
      assert.ok(nodes(root).some(node => node.role === 'status' && textOf(node) === '提示词已复制'))
    } finally { app.unmount() }
  }
  assert.equal(clipboard.length, 2)
  assert.equal(clipboard[0], clipboard[1])
})

test('剪贴板不可用或拒绝写入时，提示手动复制并保留完整提示词', async context => {
  const navigator = {}
  mockNavigator(context, navigator)
  const { app, root } = await mount(true)
  try {
    button(root, '上传模型').onClick()
    await flush()
    button(root, '打包说明').onClick()
    await flush()
    button(root, '使用 Agent 打包').onClick()
    await flush()
    const prompt = nodes(root).find(node => node['aria-label'] === 'Agent 提示词').value
    for (const clipboard of [undefined, { async writeText() { throw new Error('Permission denied') } }]) {
      navigator.clipboard = clipboard
      await assert.doesNotReject(button(root, '复制提示词').onClick())
      await flush()
      assert.ok(nodes(root).some(node => node.role === 'status' && textOf(node).includes('手动复制')))
      assert.equal(nodes(root).find(node => node['aria-label'] === 'Agent 提示词').value, prompt)
    }
  } finally { app.unmount() }
})

test('手工教程的第三步和第四步之间可查看两个配置示例', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '上传模型').onClick()
    await flush()
    button(root, '打包说明').onClick()
    await flush()
    button(root, '手工打包').onClick()
    await flush()
    const tutorial = textOf(root)
    const start = tutorial.indexOf('第三步：填写模型说明和环境依赖')
    const end = tutorial.indexOf('第四步：让平台能够调用模型')
    const examples = tutorial.slice(start, end)
    assert.ok(examples.includes('单期地物识别示例'))
    assert.ok(examples.includes('双时相变化检测示例'))
  } finally { app.unmount() }
})

test('手工教程末尾可下载完整的 LCD-Net 1.1.0 示例', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '追加版本').onClick()
    await flush()
    button(root, '打包说明').onClick()
    await flush()
    assert.equal(nodes(root).some(node => node.tag === 'a' && node.download === 'lcd-net-1.1.0.zip'), false)
    button(root, '手工打包').onClick()
    await flush()
    const tutorial = nodes(root)
    const lastStep = tutorial.findIndex(node => node.tag === 'h4' && textOf(node) === '第七步：检查后上传')
    const link = tutorial.slice(lastStep + 1).find(node => node.tag === 'a' && node.download === 'lcd-net-1.1.0.zip')
    assert.ok(lastStep >= 0 && link)
    assert.equal(link.href, '/model-package-examples/lcd-net-1.1.0.zip')
  } finally { app.unmount() }
})

test('缺失文件和名称不合法时保留可操作表单，不发送上传请求', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '上传模型').onClick()
    await flush()
    button(root, '开始上传').onClick()
    await flush()
    assert.ok(textOf(root).includes('请选择模型 ZIP 文件'))
    assert.equal(button(root, '重试上传').disabled, false)
    nodes(root).find(node => node.tag === 'input' && node.type === 'file').onChange({ target: { files: [new File(['zip'], 'model.zip')] } })
    await flush()
    button(root, '开始上传').onClick()
    await flush()
    assert.ok(textOf(root).includes('模型名称长度为 2 到 40 个字符'))
    assert.equal(runtime.uploads.length, 0)
    assert.equal(button(root, '重试上传').loading, false)
  } finally { app.unmount() }
})

test('上传与编辑目录信息遵守一致的名称、描述和标签规则，修正后规范化提交', async () => {
  for (const mode of ['upload', 'edit']) {
    const { app, root } = await mount(true)
    try {
      button(root, mode === 'upload' ? '上传模型' : '编辑').onClick()
      await flush()
      const name = nodes(root).find(node => node['aria-label'] === '模型名称')
      const description = nodes(root).find(node => node['aria-label'] === '模型描述')
      const tags = nodes(root).find(node => node['aria-label'] === '模型标签')
      if (mode === 'upload') {
        nodes(root).find(node => node.tag === 'input' && node.type === 'file').onChange({ target: { files: [new File(['zip'], 'model.zip')] } })
      }
      for (const invalid of [
        { name: ' ', description: '', tags: '', message: '模型名称长度为 2 到 40 个字符' },
        { name: '模'.repeat(41), description: '', tags: '', message: '模型名称长度为 2 到 40 个字符' },
        { name: '模型 C', description: '描'.repeat(201), tags: '', message: '描述不超过 200 字' },
        { name: '模型 C', description: '', tags: '标'.repeat(41), message: '每个标签不超过 40 字' },
        { name: '模型 C', description: '', tags: Array.from({ length: 21 }, (_, i) => `标签${i}`).join(','), message: '最多 20 个标签' },
      ]) {
        name['onUpdate:modelValue'](invalid.name)
        description['onUpdate:modelValue'](invalid.description)
        tags['onUpdate:modelValue'](invalid.tags)
        const submit = mode === 'edit' ? button(root, '保存') : button(root, '开始上传') || button(root, '重试上传')
        submit.onClick()
        await flush()
        assert.ok(textOf(root).includes(invalid.message), `${mode}: ${invalid.message}`)
        assert.equal(runtime.uploads.length + runtime.updates.length, 0)
        assert.equal(submit.disabled, false)
        assert.equal(submit.loading, false)
      }
      name['onUpdate:modelValue']('  模型 C  ')
      description['onUpdate:modelValue']('保留描述')
      tags['onUpdate:modelValue'](' RGB, 生产，RGB, ,')
      button(root, mode === 'upload' ? '重试上传' : '保存').onClick()
      await flush()
      const payload = mode === 'upload' ? {
        model_name: runtime.uploads[0].payload.get('model_name'),
        description: runtime.uploads[0].payload.get('description'),
        tags: JSON.parse(runtime.uploads[0].payload.get('tags')),
      } : runtime.updates[0].payload
      assert.deepEqual(payload, { model_name: '模型 C', description: '保留描述', tags: ['RGB', '生产'] })
      assert.equal(runtime.queries.length, 2)
    } finally { app.unmount() }
  }
})

test('上传中禁止重复提交，服务端拒绝后恢复全部按钮和文件控件并可重试', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '上传模型').onClick()
    await flush()
    nodes(root).find(node => node['aria-label'] === '模型名称')['onUpdate:modelValue']('模型 C')
    const input = nodes(root).find(node => node.tag === 'input' && node.type === 'file')
    input.onChange({ target: { files: [new File(['zip'], 'model.zip')] } })
    let rejectUpload
    runtime.upload = () => new Promise((_, reject) => { rejectUpload = reject })
    button(root, '开始上传').onClick()
    await flush()
    assert.equal(button(root, '开始上传').disabled, true)
    assert.equal(button(root, '开始上传').loading, true)
    assert.equal(button(root, '取消').disabled, true)
    assert.equal(input.disabled, true)
    rejectUpload({ isAxiosError: true, response: { status: 409, data: { detail: '该模型版本号已存在' } } })
    await flush()
    assert.ok(textOf(root).includes('该模型版本号已存在'))
    assert.equal(button(root, '重试上传').disabled, false)
    assert.equal(button(root, '重试上传').loading, false)
    assert.equal(button(root, '取消').disabled, false)
    assert.equal(input.disabled, false)
    assert.equal(nodes(root).some(node => node.loading === true), false)
    assert.equal(runtime.queries.length, 1)
    runtime.upload = async () => ({ model_id: 17, version_id: 21, version: 'v3', status: 'UPLOADING' })
    button(root, '重试上传').onClick()
    await flush()
    assert.ok(textOf(root).includes('上传完成'))
    assert.ok(textOf(root).includes('v3'))
    assert.equal(runtime.queries.length, 2)
  } finally { app.unmount() }
})

test('上传请求遭遇权限撤销后同步目录权限，保留错误且禁止再次上传', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '上传模型').onClick()
    await flush()
    nodes(root).find(node => node['aria-label'] === '模型名称')['onUpdate:modelValue']('模型 C')
    nodes(root).find(node => node.tag === 'input' && node.type === 'file').onChange({ target: { files: [new File(['zip'], 'model.zip')] } })
    runtime.admin = false
    runtime.upload = async () => { throw { isAxiosError: true, response: { status: 403, data: { detail: '仅管理员可上传模型' } } } }
    button(root, '开始上传').onClick()
    await flush()
    assert.ok(textOf(root).includes('仅管理员可上传模型'))
    assert.equal(button(root, '上传模型') === undefined, true)
    assert.equal(button(root, '编辑') === undefined, true)
    assert.equal(button(root, '重试上传').disabled, true)
    assert.equal(button(root, '重试上传').loading, false)
    assert.equal(button(root, '取消').disabled, false)
    assert.equal(nodes(root).some(node => node.loading === true), false)
    assert.equal(runtime.queries.length, 2)
  } finally { app.unmount() }
})

test('管理员给已有逻辑模型追加版本，仅提交模型身份和 ZIP，保留已有生产版本', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '追加版本').onClick()
    await flush()
    const dialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.ok(textOf(dialog).includes('为 土地 A 追加版本'))
    assert.equal(nodes(dialog).some(node => node['aria-label'] === '模型名称'), false)
    nodes(dialog).find(node => node.tag === 'input' && node.type === 'file').onChange({ target: { files: [new File(['zip'], 'next-version.zip')] } })
    button(root, '开始上传').onClick()
    await flush()
    const payload = runtime.uploads[0].payload
    assert.deepEqual([...payload.keys()], ['file', 'model_id'])
    assert.equal(payload.get('model_id'), '15')
    assert.equal(payload.get('file').name, 'next-version.zip')
    assert.equal(runtime.queries.length, 2)
    assert.ok(textOf(root).includes('v1 · PyTorch'))
    assert.ok(textOf(root).includes('上传完成：版本 v2'))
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

test('管理员查看版本阶段和诊断，重试失败后恢复按钮并可再次排队', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '版本状态').onClick()
    await flush()
    assert.ok(textOf(root).includes('验证失败'))
    assert.ok(textOf(root).includes('private stack'))
    assert.ok(textOf(root).includes('TIMEOUT'))
    runtime.retry = async () => { throw new Error('暂时无法排队') }
    button(root, '重新验证').onClick()
    await flush()
    assert.ok(textOf(root).includes('暂时无法排队'))
    assert.equal(button(root, '重新验证').disabled, false)
    assert.equal(button(root, '重新验证').loading, false)
    runtime.retry = async () => {
      runtime.versions = async url => url.endsWith('/diagnostics') ? {
        version_id: 20, version: 'v1', status: 'BUILDING', image_digest: null, identity: {}, attempts: [],
      } : { production_version_id: 20, items: [{ ...catalogRows[0].version, status: 'BUILDING' }] }
      return { status: 'UPLOADING' }
    }
    button(root, '重新验证').onClick()
    await flush()
    assert.ok(textOf(root).includes('构建中'))
    assert.equal(button(root, '重新验证'), undefined)
    assert.equal(nodes(root).some(node => node.loading === true), false)
  } finally { app.unmount() }
})

test('普通用户版本页仅查询公开摘要，诊断查询失败与权限撤销后仍可关闭', async () => {
  for (const admin of [false, true]) {
    const { app, root } = await mount(admin)
    try {
      const versions = runtime.versions
      runtime.versions = async url => {
        if (url.endsWith('/diagnostics')) {
          runtime.admin = false
          throw { isAxiosError: true, response: { status: 403, data: { detail: '管理员权限已撤销' } } }
        }
        return versions(url)
      }
      button(root, '版本状态').onClick()
      await flush()
      assert.ok(textOf(root).includes('验证失败'))
      assert.equal(textOf(root).includes('private'), false)
      assert.equal(button(root, '重新验证'), undefined)
      if (admin) assert.ok(textOf(root).includes('管理员权限已撤销'))
      assert.equal(button(root, '关闭').disabled, false)
      assert.equal(nodes(root).some(node => node.loading === true), false)
      button(root, '关闭').onClick()
      await flush()
      assert.equal(nodes(root).some(node => node.tag === 'el-dialog'), false)
    } finally { app.unmount() }
  }
})


test('管理员切换生产版本和下线后同步版本标识与目录，历史保留提示可见', async () => {
  const { app, root } = await mount(true)
  try {
    let production = 20
    let offline = false
    const requests = []
    runtime.versions = async url => url.endsWith('/diagnostics') ? {
      version_id: 21, version: 'v2', status: offline ? 'OFFLINE' : 'AVAILABLE', image_digest: 'private', identity: {}, attempts: [],
    } : { production_version_id: production, items: [
      { ...catalogRows[0].version, id: 21, version: 'v2', status: offline ? 'OFFLINE' : 'AVAILABLE' },
      catalogRows[0].version,
    ] }
    runtime.manage = async url => {
      requests.push(url)
      production = url.endsWith('/production') ? 21 : null
      offline = url.endsWith('/offline')
      return { production_version_id: production }
    }
    button(root, '版本状态').onClick()
    await flush()
    assert.ok(textOf(root).includes('历史结果'))
    assert.ok(textOf(root).includes('生产版本'))
    button(root, '设为生产版本').onClick()
    await flush()
    assert.deepEqual(requests, ['/models/15/versions/21/production'])
    assert.equal(runtime.queries.length, 2)
    const cells = nodes(root).filter(node => node.tag === 'cell')
    assert.ok(cells.some(node => textOf(node).includes('v2') && textOf(node).includes('生产版本')))
    button(root, '下线版本').onClick()
    await flush()
    assert.deepEqual(requests, ['/models/15/versions/21/production', '/models/15/versions/21/offline'])
    assert.ok(textOf(root).includes('已下线'))
    assert.equal(runtime.queries.length, 3)
  } finally { app.unmount() }
})

test('版本切换失败恢复按钮可重试；权限撤销后隐藏管理入口并保留错误', async () => {
  const { app, root } = await mount(true)
  try {
    runtime.versions = async url => url.endsWith('/diagnostics') ? {
      version_id: 21, version: 'v2', status: 'AVAILABLE', image_digest: 'private', identity: {}, attempts: [],
    } : { production_version_id: null, items: [{ ...catalogRows[0].version }] }
    let rejectRequest
    runtime.manage = () => new Promise((_, reject) => { rejectRequest = reject })
    button(root, '版本状态').onClick()
    await flush()
    button(root, '设为生产版本').onClick()
    await flush()
    assert.equal(button(root, '设为生产版本').disabled, true)
    rejectRequest({ isAxiosError: true, response: { status: 409, data: { detail: '版本状态已改变' } } })
    await flush()
    assert.ok(textOf(root).includes('版本状态已改变'))
    assert.equal(button(root, '设为生产版本').disabled, false)
    runtime.admin = false
    runtime.manage = async () => { throw { isAxiosError: true, response: { status: 403, data: { detail: '管理员权限已撤销' } } } }
    button(root, '设为生产版本').onClick()
    await flush()
    assert.ok(textOf(root).includes('管理员权限已撤销'))
    assert.equal(button(root, '设为生产版本'), undefined)
    assert.equal(button(root, '下线版本'), undefined)
    assert.equal(button(root, '关闭').disabled, false)
  } finally { app.unmount() }
})

test('普通用户可看生产标识但不能切换或下线版本', async () => {
  const { app, root } = await mount()
  try {
    runtime.versions = async () => ({ production_version_id: 20, items: [catalogRows[0].version] })
    button(root, '版本状态').onClick()
    await flush()
    const dialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.ok(textOf(dialog).includes('生产版本'))
    assert.equal(button(root, '设为生产版本'), undefined)
    assert.equal(button(root, '下线版本'), undefined)
  } finally { app.unmount() }
})


for (const outcome of ['success', 'failure']) {
  test(`生产变更延迟响应时阻止全部关闭入口，${outcome}后恢复关闭`, async () => {
    const { app, root } = await mount(true)
    try {
      let production = 20
      const list = runtime.list
      runtime.list = async params => {
        const result = await list(params)
        result.items = result.items.map(item => item.id === 15 ? {
          ...item, production_version_id: production,
          version: { ...catalogRows[0].version, id: production, version: production === 20 ? 'v1' : 'v2' },
        } : item)
        return result
      }
      runtime.versions = async url => url.endsWith('/diagnostics') ? {
        version_id: 21, version: 'v2', status: 'AVAILABLE', image_digest: 'private', identity: {}, attempts: [],
      } : { production_version_id: production, items: [
        { ...catalogRows[0].version, id: 21, version: 'v2' }, catalogRows[0].version,
      ] }
      let resolveRequest, rejectRequest
      runtime.manage = () => new Promise((resolve, reject) => { resolveRequest = resolve; rejectRequest = reject })
      button(root, '版本状态').onClick()
      await flush()
      button(root, '设为生产版本').onClick()
      await flush()
      // Exercise the actual footer close callback while the mutation is pending.
      button(root, '关闭').onClick()
      await flush()
      let dialog = nodes(root).find(node => node.tag === 'el-dialog')
      assert.notEqual(dialog, undefined)
      assert.equal(button(root, '关闭').disabled, true)
      assert.equal(dialog['show-close'], false)
      assert.equal(dialog['close-on-click-modal'], false)
      assert.equal(dialog['close-on-press-escape'], false)
      let closeHookCompleted = false
      dialog['before-close'](() => { closeHookCompleted = true })
      dialog['onUpdate:modelValue'](false)
      await flush()
      assert.equal(closeHookCompleted, false)
      assert.notEqual(nodes(root).find(node => node.tag === 'el-dialog'), undefined)
      assert.equal(runtime.queries.length, 1)
      if (outcome === 'success') {
        production = 21
        resolveRequest({ production_version_id: 21 })
      } else {
        rejectRequest({ isAxiosError: true, response: { status: 409, data: { detail: '生产版本切换失败' } } })
      }
      await flush()
      assert.equal(button(root, '关闭').disabled, false)
      dialog = nodes(root).find(node => node.tag === 'el-dialog')
      assert.equal(dialog['show-close'], true)
      assert.equal(dialog['close-on-click-modal'], true)
      assert.equal(dialog['close-on-press-escape'], true)
      dialog['before-close'](() => { closeHookCompleted = true })
      assert.equal(closeHookCompleted, true)
      if (outcome === 'success') {
        assert.equal(runtime.queries.length, 2)
        assert.ok(textOf(root).includes('v2 · PyTorch'))
        assert.ok(nodes(root).filter(node => node.tag === 'cell').some(node => textOf(node).includes('v2') && textOf(node).includes('生产版本')))
      } else {
        assert.ok(textOf(root).includes('生产版本切换失败'))
        assert.equal(runtime.queries.length, 1)
      }
      button(root, '关闭').onClick()
      await flush()
      assert.equal(nodes(root).some(node => node.tag === 'el-dialog'), false)
    } finally { app.unmount() }
  })
}
