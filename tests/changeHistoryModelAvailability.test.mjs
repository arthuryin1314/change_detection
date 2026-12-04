/* eslint vue/one-component-per-file: "off" -- Component integration test with local UI stubs. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { setImmediate } from 'node:timers/promises'
import { createServer, transformWithEsbuild } from 'vite'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createRenderer, defineComponent, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

const api = { list: null, detail: null }
globalThis.__changeHistoryTest = api
const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true, hmr: false },
  plugins: [{
    name: 'change-history-test', enforce: 'pre',
    resolveId(id) {
      if (id.endsWith('BinaryChangeResultDetail.vue')) return '\0binary-change-result'
    },
    async load(id) {
      if (id.endsWith('/utils/request.ts')) return `
        export default { get(url, { params } = {}) {
          const api = globalThis.__changeHistoryTest
          if (url === '/change-results/history/unified') return api.list(params.page, params.page_size, params.mode)
          if (url === '/change-results/history/178') return api.detail(178)
          throw new Error('Unexpected history request: ' + url)
        } }
      `
      if (id.endsWith('/api/images.ts')) return 'export const getImageDetails = () => { throw new Error("unexpected image request") }'
      if (id === '\0binary-change-result') return `
        import { h } from 'vue'
        export default { props: ['taskId'], render() { return h('div', '二值详情 ' + this.taskId) } }
      `
      if (['ChangeReportPreview.vue', 'ChangeResultVisualization.vue', 'ImagePreviewDialog.vue'].some(name => id.endsWith(name))) {
        return 'export default { render() { return null } }'
      }
      if (id.endsWith('.vue')) {
        const { descriptor } = parse(await readFile(id, 'utf8'))
        return (await transformWithEsbuild(
          compileScript(descriptor, { id: 'history-test', inlineTemplate: true }).content,
          id + '.ts', { loader: 'ts' },
        )).code
      }
    },
  }],
})
const { default: Page } = await server.ssrLoadModule('/src/views/changeHistory/index.vue')
test.after(async () => { await server.close(); delete globalThis.__changeHistoryTest })

const binaryTaskId = '00000000000000000000000000000178'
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

function textOf(node) {
  return nodes(node).map(child => child.text).join(' ')
}

async function flush() {
  await setImmediate()
  await nextTick()
}

async function mount({ url = '/change-history', modelAvailable = true } = {}) {
  const source = { image: { id: 1, name: '历史影像' }, model: { id: 145, name: '历史模型' } }
  const snapshot = {
    source_image_id: 1, source_model_id: 145, source,
    image_content_sha256: 'image-hash', weight_content_sha256: 'weight-hash',
    pipeline_version: 'pipeline-v1', classification_scheme_version: 'scheme-v1',
  }
  const completedAt = '2026-10-19T02:09:04Z'
  const detail = {
    result_id: 178, model_available: modelAvailable, result_status: 'AVAILABLE',
    completed_at: completedAt, calculated_at: completedAt,
    before: snapshot, after: snapshot, classes: [{ id: 0, name: '耕地' }],
    matrix_m2: [[123]], common_valid_area_m2: 123,
  }
  const classification = {
    mode: 'classification', result_id: 178, model_available: modelAvailable, result_status: 'AVAILABLE',
    completed_at: completedAt,
    source: {
      before: { name: '历史影像', capture_date: null }, after: { name: '历史影像', capture_date: null },
      model: { name: '历史模型' },
    },
  }
  const binary = {
    mode: 'binary', result_id: binaryTaskId, result_status: 'AVAILABLE', completed_at: completedAt,
    source: {
      before: { name: '前期影像', capture_date: '2026-07-02' }, after: { name: '后期影像', capture_date: '2026-07-15' },
      model: { name: 'LCD-Net' },
    },
  }
  const listRequests = []
  const detailRequests = []
  api.list = async (page, pageSize, mode) => {
    listRequests.push({ page, mode })
    const items = mode === 'classification'
      ? [classification]
      : mode === 'binary' ? [binary] : [classification, binary]
    return { items, total: items.length, page, page_size: pageSize }
  }
  api.detail = async id => {
    detailRequests.push(id)
    assert.equal(id, 178)
    return detail
  }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ name: 'ChangeHistory', path: '/change-history', component: Page }],
  })
  await router.push(url)
  const root = { children: [] }
  const app = renderer.createApp(Page)
  app.use(router)
  for (const name of ['ElButton', 'ElSelect', 'ElOption', 'ElTag', 'ElAlert', 'ElEmpty', 'ElPagination']) {
    app.component(name, defineComponent({ setup(_, { attrs, slots }) {
      return () => h(name, attrs, slots.default ? slots.default() : [])
    } }))
  }
  app.directive('loading', {})
  app.mount(root)
  await flush()
  return {
    root, router, listRequests, detailRequests,
    close: () => app.unmount(),
    async selectMode(mode) {
      const filter = nodes(root).find(node => node['aria-label'] === '检测模式')
      assert.ok(filter, '历史页应有模式筛选控件')
      filter['onUpdate:modelValue'](mode)
      await flush()
    },
    async openRow(imageName) {
      const button = nodes(root).find(node => node.tag === 'button' && textOf(node).includes(imageName))
      assert.ok(button, `应有“${imageName}”记录`)
      button.onClick()
      await flush()
    },
  }
}

test('统一历史筛选重置页码，并在详情导航和浏览器返回中保留筛选模式', async () => {
  const context = await mount({ url: '/change-history?page=2' })
  try {
    assert.match(textOf(context.root), /历史影像/)
    await context.selectMode('binary')
    assert.deepEqual(context.listRequests, [{ page: 2, mode: null }, { page: 1, mode: 'binary' }])
    assert.match(textOf(context.root), /LCD-Net/)
    assert.doesNotMatch(textOf(context.root), /历史影像/)
    await context.openRow('前期影像')
    assert.ok(textOf(context.root).includes(`二值详情 ${binaryTaskId}`))
    assert.equal(context.router.currentRoute.value.query.mode, 'binary')
    assert.deepEqual(context.detailRequests, [])

    context.router.back()
    await flush()
    assert.equal(context.router.currentRoute.value.query.mode, 'binary')
    assert.doesNotMatch(textOf(context.root), /二值详情/)
    await context.selectMode('all')
    await context.openRow('历史影像')
    assert.deepEqual(context.detailRequests, [178])
    assert.match(textOf(context.root), /地物变化转移矩阵/)
    assert.doesNotMatch(textOf(context.root), /二值详情/)
  } finally { context.close() }
})

test('手写的无效二值直达标识不打开详情，历史列表仍可用', async () => {
  for (const id of ['..', 'other%2F178']) {
    const context = await mount({ url: `/change-history?resultId=binary:${id}` })
    try {
      assert.match(textOf(context.root), /前期影像/)
      assert.doesNotMatch(textOf(context.root), /二值详情/)
      assert.deepEqual(context.detailRequests, [])
    } finally { context.close() }
  }
})

test('旧模型清空后原分类直达链接仍展示矩阵和报告入口，并提示无法重跑', async () => {
  const context = await mount({ url: '/change-history?resultId=178', modelAvailable: false })
  try {
    assert.deepEqual(context.detailRequests, [178])
    assert.ok(nodes(context.root).some(node => node.tag === 'table'))
    await context.selectMode('classification')
    await context.openRow('历史影像')
    const text = textOf(context.root)
    assert.equal((text.match(/原模型不可用/g) || []).length, 2)
    assert.match(text, /不能重新执行/)
    assert.match(text, /历史模型/)
    assert.match(text, /预览 PDF 报告/)
    assert.match(text, /可查看/)
    assert.ok(nodes(context.root).some(node => node.tag === 'table'))
  } finally { context.close() }
})

test('模型仍有关联时不误报不可用', async () => {
  const context = await mount({ url: '/change-history?resultId=178' })
  try {
    assert.doesNotMatch(textOf(context.root), /原模型不可用/)
  } finally { context.close() }
})
