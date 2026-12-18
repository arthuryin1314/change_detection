/* eslint vue/one-component-per-file: "off" -- Component integration test with local UI stubs. */
import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { setImmediate } from 'node:timers/promises'
import { createServer, transformWithEsbuild } from 'vite'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createRenderer, defineComponent, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

const api = { list: null, detail: null, messages: [] }
globalThis.__changeHistoryTest = api
const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  ssr: { noExternal: ['element-plus'] },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true, hmr: false },
  plugins: [{
    name: 'change-history-test', enforce: 'pre',
    resolveId(id, importer) {
      if (id === 'element-plus' && importer?.endsWith('/ResultHistoryPage.vue')) return '\0history-test:message'
    },
    async load(id) {
      if (id === '\0history-test:message') return 'export const ElMessage = options => globalThis.__changeHistoryTest.messages.push(options)'
      if (id.endsWith('/utils/http/request.ts')) return `
        export default { get(url, options = {}) {
          const api = globalThis.__changeHistoryTest
          const { params } = options
          if (url === '/identification-results/history') return api.identificationList(params)
          if (url.startsWith('/identification-results/history/')) return api.identificationDetail(url.split('/').at(-1))
          if (url === '/change-results/history/unified') return api.list(params.page, params.page_size, params.mode)
          if (url === '/change-results/history/178') return api.detail(178)
          if (url === '/change-results/history/178/report.pdf') return api.classificationReport(options)
          if (url === '/change-results/history/178/vector') return api.classificationVector(options)
          if (url.startsWith('/binary-change-tasks/')) return api.binary(url, options)
          throw new Error('Unexpected history request: ' + url)
        }, post(url, body) {
          const api = globalThis.__changeHistoryTest
          if (url === '/identification-results/history/delete-preview') return api.identificationDeletePreview(body)
          if (url === '/identification-results/history/delete-confirm') return api.identificationDeleteConfirm(body)
          if (url === '/change-results/history/delete-preview') return api.deletePreview(body)
          if (url === '/change-results/history/delete-confirm') return api.deleteConfirm(body)
          throw new Error('Unexpected history request: ' + url)
        } }
      `
      if (id.endsWith('/api/image/catalog.ts')) return 'export const getImageDetails = () => { throw new Error("unexpected image request") }'
      if (id.endsWith('/IdentificationHistoryDetail.vue')) return `
        import { h } from 'vue'
        export default { props: ['detail'], render() { return h('p', this.detail.source.image.name + '详情') } }
      `
      if (['ChangeResultVisualization.vue', 'ImagePreviewDialog.vue'].some(name => id.endsWith(name))) {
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
const { default: IdentificationPage } = await server.ssrLoadModule('/src/views/identificationHistory/index.vue')
test.after(async () => { await server.close(); delete globalThis.__changeHistoryTest })

const binaryTaskId = '00000000000000000000000000000178'
const binaryResultPath = `/binary-change-tasks/${binaryTaskId}/result`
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

async function mountPage({ name, path, page, url }) {
  api.messages.length = 0
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ name, path, component: page }],
  })
  await router.push(url)
  const root = { children: [] }
  const app = renderer.createApp(page)
  app.use(router)
  for (const name of ['ElButton', 'ElSelect', 'ElOption', 'ElTag', 'ElAlert', 'ElEmpty', 'ElPagination']) {
    app.component(name, defineComponent({ setup(_, { attrs, slots }) {
      return () => h(name, attrs, slots.default ? slots.default() : [])
    } }))
  }
  app.component('ElDialog', defineComponent({
    props: { modelValue: Boolean },
    setup(props, { slots }) {
      return () => props.modelValue ? h('dialog', {}, [...slots.default(), ...slots.footer()]) : null
    },
  }))
  app.directive('loading', {})
  app.mount(root)
  await flush()
  return { root, router, close: () => app.unmount() }
}

function messageText(options) {
  if (typeof options.message === 'string') return options.message
  const root = { children: [] }
  renderer.render(options.message, root)
  const text = textOf(root)
  renderer.render(null, root)
  return text
}

async function clickButton(root, label) {
  const button = nodes(root).find(node => ['button', 'ElButton'].includes(node.tag) && textOf(node).trim() === label)
  assert.ok(button && !button.disabled, `应可点击“${label}”`)
  button.onClick()
  await flush()
}

async function check(root, label, checked = true) {
  const checkbox = nodes(root).find(node => node.tag === 'input' && node['aria-label'] === label)
  assert.ok(checkbox && !checkbox.disabled, `应可勾选“${label}”`)
  checkbox.onChange({ target: { checked } })
  await flush()
}

function mountIdentification(url = '/identification-history') {
  return mountPage({ name: 'IdentificationHistory', path: '/identification-history', page: IdentificationPage, url })
}

function identificationRow(index) {
  return {
    result_id: `result-${index}`, model_available: true, completed_at: null, area_status: 'SUCCEEDED',
    source: { image: { name: `识别影像 ${index}` }, model: { name: '识别模型' } },
  }
}

function referenced(resultId, referenceId) {
  return {
    result_id: resultId, reason: 'REFERENCED',
    references: [{ result_id: referenceId, before_image_name: '一期影像', after_image_name: '二期影像' }],
  }
}

async function mount({
  url = '/change-history',
  modelAvailable = true,
  binaryStatistics = { changed_area_m2: 80_000, valid_area_m2: 1_000_000, change_ratio: 0.08 },
  binaryChangedPixels = 2,
  binaryResultError = null,
} = {}) {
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
  const binaryRequests = []
  const classificationReportRequests = []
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
  api.binary = async (url, options) => {
    binaryRequests.push(url)
    if (url === binaryResultPath) {
      if (binaryResultError !== null) throw binaryResultError
      return {
        task_id: binaryTaskId, status: 'SUCCEEDED',
        source: { ...binary.source, model: { ...binary.source.model, version: '旧版本 v1.0', threshold: 0.5 } },
        changed_pixels: binaryChangedPixels, ...binaryStatistics,
        artifact: { width: 5, height: 8, crs: 'EPSG:4528', valid_pixels: 31, nodata: 255 },
      }
    }
    assert.equal(options.responseType, 'blob')
    if (url === binaryResultPath + '/vector') return api.binaryVector(options)
    if (url === binaryResultPath + '/preview') return new Blob(['preview'], { type: 'image/png' })
    if (url === binaryResultPath + '/raster') return new Blob(['raster'], { type: 'image/tiff' })
    assert.equal(url, binaryResultPath + '/report.pdf')
    return new Blob(['saved-binary-report'], { type: 'application/pdf' })
  }
  api.classificationReport = async (options) => {
    classificationReportRequests.push(options.params)
    assert.equal(options.responseType, 'blob')
    return new Blob(['original-classification-report'], { type: 'application/pdf' })
  }
  const { root, router, close } = await mountPage({ name: 'ChangeHistory', path: '/change-history', page: Page, url })
  return {
    root, router, listRequests, detailRequests, binaryRequests, classificationReportRequests,
    close,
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
    async openReport() {
      const button = nodes(root).find(node => node.tag === 'ElButton' && textOf(node).includes('预览 PDF 报告'))
      assert.ok(button, '历史详情应有 PDF 报告入口')
      button.onClick()
      await flush()
      const frame = nodes(root).find(node => node.tag === 'iframe')
      assert.ok(frame, '历史报告应在弹窗中预览')
      return frame
    },
  }
}

test('统一历史保留筛选模式，二值详情使用已保存结果预览和下载 PDF', async () => {
  const context = await mount({ url: '/change-history?page=2' })
  try {
    assert.match(textOf(context.root), /历史影像/)
    await context.selectMode('binary')
    assert.deepEqual(context.listRequests, [{ page: 2, mode: null }, { page: 1, mode: 'binary' }])
    assert.match(textOf(context.root), /LCD-Net/)
    assert.doesNotMatch(textOf(context.root), /历史影像/)
    await context.openRow('前期影像')
    assert.match(textOf(context.root), /旧版本 v1.0/)
    assert.match(textOf(context.root), /变化面积\s+8 公顷/)
    assert.match(textOf(context.root), /两期共同有效面积\s+100 公顷/)
    assert.match(textOf(context.root), /变化占比\s+8%/)
    assert.equal(context.router.currentRoute.value.query.mode, 'binary')
    assert.deepEqual(context.detailRequests, [])

    const frame = await context.openReport()
    assert.equal(await resolveObjectURL(frame.src).text(), 'saved-binary-report')
    const oldDocument = globalThis.document
    const downloads = []
    globalThis.document = { createElement: () => ({
      click() { downloads.push({ url: this.href, filename: this.download }) },
    }) }
    try {
      const downloadButton = nodes(context.root).find(node => node.tag === 'ElButton' && textOf(node).includes('导出 PDF'))
      assert.ok(downloadButton, '历史报告弹窗应提供 PDF 下载入口')
      downloadButton.onClick()
      assert.deepEqual(downloads, [{ url: frame.src, filename: `二值变化检测报告-${binaryTaskId}.pdf` }])
    } finally {
      if (oldDocument === undefined) delete globalThis.document
      else globalThis.document = oldDocument
    }
    assert.deepEqual(context.binaryRequests, [binaryResultPath, binaryResultPath + '/preview', binaryResultPath + '/report.pdf'])

    context.router.back()
    await flush()
    assert.equal(context.router.currentRoute.value.query.mode, 'binary')
    assert.ok(!nodes(context.root).some(node => node['aria-label'] === '二值变化检测结果'))
    assert.equal(resolveObjectURL(frame.src), undefined)
    await context.selectMode('all')
    await context.openRow('历史影像')
    assert.deepEqual(context.detailRequests, [178])
    assert.match(textOf(context.root), /地物变化转移矩阵/)
    assert.ok(!nodes(context.root).some(node => node['aria-label'] === '二值变化检测结果'))
  } finally { context.close() }
})

test('混合变化历史全选本页时，预览并删除两种结果后关闭已删二值详情', async () => {
  const context = await mount()
  const selectedIds = [178, `binary:${binaryTaskId}`]
  const requests = []
  const confirmRequests = []
  api.deletePreview = async body => {
    requests.push(body)
    return { deletable_ids: selectedIds, excluded: [], confirmation_token: 'preview-mixed' }
  }
  api.deleteConfirm = async body => {
    confirmRequests.push(body)
    api.list = async (page, pageSize) => ({ items: [], total: 0, page, page_size: pageSize })
    return { deleted_ids: selectedIds, skipped: [] }
  }
  try {
    await context.openRow('前期影像')
    assert.equal(context.router.currentRoute.value.query.resultId, `binary:${binaryTaskId}`)
    await check(context.root, '全选本页')
    await clickButton(context.root, '预览删除')
    assert.deepEqual(requests, [{ result_ids: selectedIds }])
    const dialog = nodes(context.root).find(node => node.tag === 'dialog')
    assert.match(textOf(dialog), /可删除 2 条/)
    assert.match(textOf(dialog), /历史影像/)
    assert.match(textOf(dialog), /前期影像/)
    await clickButton(context.root, '确认删除 2 条')
    assert.deepEqual(confirmRequests, [{ confirmation_token: 'preview-mixed' }])
    assert.equal(context.router.currentRoute.value.query.resultId, undefined)
    assert.doesNotMatch(textOf(context.root), /历史影像|前期影像/)
    assert.equal(api.messages.length, 1)
    assert.equal(api.messages[0].type, 'success')
    assert.match(messageText(api.messages[0]), /已删除 2 条，跳过 0 条/)
    assert.doesNotMatch(textOf(context.root), /已删除|跳过/)
    assert.deepEqual(context.binaryRequests, [binaryResultPath, binaryResultPath + '/preview'])
    assert.deepEqual(context.detailRequests, [])
  } finally { context.close() }
})

test('混合变化历史只勾选分类对比时，二值结果仍可查看', async () => {
  const context = await mount()
  const requests = []
  const list = api.list
  api.deletePreview = async body => {
    requests.push(body)
    return { deletable_ids: [178], excluded: [], confirmation_token: 'preview-classification' }
  }
  api.deleteConfirm = async body => {
    assert.deepEqual(body, { confirmation_token: 'preview-classification' })
    api.list = async (...args) => {
      const page = await list(...args)
      const items = page.items.filter(row => row.mode === 'binary')
      return { ...page, items, total: items.length }
    }
    return { deleted_ids: [178], skipped: [] }
  }
  try {
    await check(context.root, '选择 历史影像 → 历史影像')
    await clickButton(context.root, '预览删除')
    assert.deepEqual(requests, [{ result_ids: [178] }])
    const dialog = nodes(context.root).find(node => node.tag === 'dialog')
    assert.match(textOf(dialog), /历史影像/)
    assert.doesNotMatch(textOf(dialog), /前期影像/)
    await clickButton(context.root, '确认删除 1 条')
    assert.doesNotMatch(textOf(context.root), /历史影像/)
    await context.openRow('前期影像')
    assert.deepEqual(context.binaryRequests, [binaryResultPath, binaryResultPath + '/preview'])
  } finally { context.close() }
})

test('识别历史从勾选 5 条中只确认预览的 3 条，实际删 2 条并刷新跳过的详情', async () => {
  const initialRows = [1, 2, 3, 4, 5].map(identificationRow)
  let rows = initialRows
  const detailRequests = []
  api.identificationList = async ({ page, page_size }) => ({ items: rows, total: rows.length, page, page_size })
  api.identificationDetail = async id => {
    detailRequests.push(id)
    return rows.find(row => row.result_id === id)
  }
  api.identificationDeletePreview = async body => {
    assert.deepEqual(body, { result_ids: ['result-1', 'result-2', 'result-3', 'result-4', 'result-5'] })
    return {
      confirmation_token: 'only-1-2-3', deletable_ids: ['result-1', 'result-2', 'result-3'],
      excluded: [referenced('result-4', 104), referenced('result-5', 105)],
    }
  }
  api.identificationDeleteConfirm = async body => {
    assert.deepEqual(body, { confirmation_token: 'only-1-2-3' })
    rows = initialRows.slice(2)
    return { deleted_ids: ['result-1', 'result-2'], skipped: [referenced('result-3', 103)] }
  }
  const { root, close, router } = await mountIdentification('/identification-history?resultId=result-3')
  try {
    await check(root, '全选本页')
    await clickButton(root, '预览删除')
    const dialog = nodes(root).find(node => node.tag === 'dialog')
    assert.match(textOf(dialog), /已选 5 条/)
    assert.match(textOf(dialog), /可删除 3 条/)
    assert.match(textOf(dialog), /无法删除 2 条/)
    assert.match(textOf(dialog), /被引用 2 条/)
    assert.match(textOf(dialog), /仍被分类对比引用/)
    assert.match(textOf(dialog), /对比 #104/)
    await clickButton(root, '确认删除 3 条')
    assert.equal(api.messages.length, 1)
    assert.equal(api.messages[0].type, 'warning')
    const message = messageText(api.messages[0])
    assert.match(message, /已删除 2 条，跳过 1 条/)
    assert.match(message, /识别影像 3.*仍被分类对比引用/)
    assert.match(message, /对比 #103/)
    assert.doesNotMatch(textOf(root), /已删除|跳过|对比 #103/)
    assert.doesNotMatch(textOf(root), /识别影像 [12]\b/)
    assert.match(textOf(root), /识别影像 4/)
    assert.match(textOf(root), /识别影像 5/)
    assert.match(textOf(root), /识别影像 3详情/)
    assert.equal(router.currentRoute.value.query.resultId, 'result-3')
    assert.deepEqual(detailRequests, ['result-3', 'result-3'])
  } finally { close() }
})

test('单选的识别结果被引用时预览解释原因且不提供确认删除', async () => {
  const rows = [identificationRow(1), identificationRow(2)]
  api.identificationList = async ({ page, page_size }) => ({ items: rows, total: 2, page, page_size })
  api.identificationDeletePreview = async body => {
    assert.deepEqual(body, { result_ids: ['result-2'] })
    return { confirmation_token: null, deletable_ids: [], excluded: [referenced('result-2', 102)] }
  }
  const { root, close } = await mountIdentification()
  try {
    await check(root, '选择 识别影像 2')
    await clickButton(root, '预览删除')
    const dialog = nodes(root).find(node => node.tag === 'dialog')
    const preview = textOf(dialog)
    assert.match(preview, /已选 1 条/)
    assert.match(preview, /可删除 0 条/)
    assert.match(preview, /被引用 1 条/)
    assert.match(preview, /识别影像 2.*仍被分类对比引用/)
    assert.match(preview, /一期影像.*二期影像.*对比 #102/)
    assert.doesNotMatch(preview, /确认删除/)
    await clickButton(root, '关闭')
    assert.ok(!nodes(root).some(node => node.tag === 'dialog'))
  } finally { close() }
})

test('删除最后一页仅有的识别结果后关闭已删详情并回到仍有记录的页', async () => {
  const firstPage = Array.from({ length: 20 }, (_, index) => identificationRow(index + 1))
  const lastRow = identificationRow(21)
  let deleted = false
  const listPages = []
  const detailRequests = []
  api.identificationList = async ({ page, page_size }) => {
    listPages.push(page)
    return { items: page === 1 ? firstPage : deleted ? [] : [lastRow], total: deleted ? 20 : 21, page, page_size }
  }
  api.identificationDetail = async id => {
    detailRequests.push(id)
    return lastRow
  }
  api.identificationDeletePreview = async body => {
    assert.deepEqual(body, { result_ids: ['result-21'] })
    return { confirmation_token: 'last-row-token', deletable_ids: ['result-21'], excluded: [] }
  }
  api.identificationDeleteConfirm = async () => {
    deleted = true
    return { deleted_ids: ['result-21'], skipped: [] }
  }
  const { root, close, router } = await mountIdentification('/identification-history?page=2&resultId=result-21')
  try {
    await check(root, '选择 识别影像 21')
    await clickButton(root, '预览删除')
    await clickButton(root, '确认删除 1 条')
    assert.match(messageText(api.messages[0]), /已删除 1 条/)
    assert.match(textOf(root), /识别影像 20/)
    assert.doesNotMatch(textOf(root), /识别影像 21/)
    assert.deepEqual(router.currentRoute.value.query, { page: '1' })
    assert.deepEqual(listPages, [2, 2, 1])
    assert.deepEqual(detailRequests, ['result-21'])
  } finally { close() }
})

test('取消和切页使已发出的预览失效，加载下一页时不能全选上一页', async () => {
  const nextPage = Promise.withResolvers()
  const requests = []
  const previews = []
  api.identificationList = async ({ page, page_size }) => page === 1
    ? { items: [identificationRow(1), identificationRow(2)], total: 21, page, page_size }
    : nextPage.promise
  api.identificationDeletePreview = body => {
    requests.push(body)
    const preview = Promise.withResolvers()
    previews.push(preview)
    return preview.promise
  }
  const { root, close } = await mountIdentification()
  try {
    await check(root, '选择 识别影像 1')
    await check(root, '选择 识别影像 2')
    await clickButton(root, '预览删除')
    await clickButton(root, '取消')
    previews[0].resolve({ confirmation_token: 'cancelled', deletable_ids: ['result-1', 'result-2'], excluded: [] })
    await flush()
    assert.ok(!nodes(root).some(node => node.tag === 'dialog'))

    await check(root, '选择 识别影像 2', false)
    await clickButton(root, '预览删除')
    nodes(root).find(node => node.tag === 'ElPagination').onCurrentChange(2)
    await flush()
    assert.ok(!nodes(root).some(node => node['aria-label'] === '全选本页'))
    assert.equal(nodes(root).find(node => node['aria-label'] === '选择 识别影像 1').disabled, true)
    previews[1].resolve({ confirmation_token: 'old-page', deletable_ids: ['result-1'], excluded: [] })
    nextPage.resolve({ items: [identificationRow(21)], total: 21, page: 2, page_size: 20 })
    await flush()
    assert.ok(!nodes(root).some(node => node.tag === 'dialog'))
    const previewButton = nodes(root).find(node => node.tag === 'ElButton' && textOf(node).trim() === '预览删除')
    assert.equal(previewButton.disabled, true)
    await check(root, '全选本页')
    await clickButton(root, '预览删除')
    assert.deepEqual(requests, [
      { result_ids: ['result-1', 'result-2'] },
      { result_ids: ['result-1'] },
      { result_ids: ['result-21'] },
    ])
  } finally { close() }
})

test('切换同页的变化模式后，迟到的分类对比预览不会在二值历史中打开', async () => {
  const context = await mount({ url: '/change-history?mode=classification' })
  const pending = Promise.withResolvers()
  api.deletePreview = () => pending.promise
  try {
    await check(context.root, '全选本页')
    await clickButton(context.root, '预览删除')
    await context.selectMode('binary')
    pending.resolve({ confirmation_token: 'old-mode', deletable_ids: [178], excluded: [] })
    await flush()
    assert.match(textOf(context.root), /LCD-Net/)
    assert.ok(!nodes(context.root).some(node => node.tag === 'dialog'))
    const binaryCheckbox = nodes(context.root).find(node => node['aria-label'] === '选择 前期影像 → 后期影像')
    assert.equal(binaryCheckbox.checked, false)
    await context.selectMode('classification')
    const previewButton = nodes(context.root).find(node => node.tag === 'ElButton' && textOf(node).trim() === '预览删除')
    assert.equal(previewButton.disabled, true)
  } finally { context.close() }
})

test('按二值模式筛选后单独删除二值结果，分类对比仍可查看', async () => {
  const context = await mount({ url: '/change-history?mode=binary' })
  const binaryHistoryId = `binary:${binaryTaskId}`
  const requests = []
  const list = api.list
  api.deletePreview = async body => {
    requests.push(body)
    return { deletable_ids: [binaryHistoryId], excluded: [], confirmation_token: 'preview-binary' }
  }
  api.deleteConfirm = async body => {
    assert.deepEqual(body, { confirmation_token: 'preview-binary' })
    api.list = async (...args) => {
      const page = await list(...args)
      const items = page.items.filter(row => row.mode === 'classification')
      return { ...page, items, total: items.length }
    }
    return { deleted_ids: [binaryHistoryId], skipped: [] }
  }
  try {
    await check(context.root, '选择 前期影像 → 后期影像')
    await clickButton(context.root, '预览删除')
    assert.deepEqual(requests, [{ result_ids: [binaryHistoryId] }])
    await clickButton(context.root, '确认删除 1 条')
    assert.equal(context.router.currentRoute.value.query.mode, 'binary')
    assert.ok(nodes(context.root).some(node => node.tag === 'ElEmpty' && node.description === '暂无已保存结果'))
    await context.selectMode('all')
    assert.doesNotMatch(textOf(context.root), /前期影像/)
    await context.openRow('历史影像')
    assert.match(textOf(context.root), /地物变化转移矩阵/)
  } finally { context.close() }
})

test('确认提交期间只发送一次请求，接口回滚后保留列表和详情且不计为已删除', async () => {
  const row = identificationRow(1)
  const pending = Promise.withResolvers()
  const requests = []
  const listRequests = []
  api.identificationList = async ({ page, page_size }) => {
    listRequests.push(page)
    return { items: [row], total: 1, page, page_size }
  }
  api.identificationDetail = async () => row
  api.identificationDeletePreview = async () => ({
    confirmation_token: 'checked-one', deletable_ids: ['result-1'], excluded: [],
  })
  api.identificationDeleteConfirm = body => {
    requests.push(body)
    return pending.promise
  }
  const { root, close, router } = await mountIdentification('/identification-history?resultId=result-1')
  try {
    await check(root, '选择 识别影像 1')
    await clickButton(root, '预览删除')
    await clickButton(root, '确认删除 1 条')
    const dialog = nodes(root).find(node => node.tag === 'dialog')
    for (const label of ['确认删除 1 条', '取消']) {
      const button = nodes(dialog).find(node => node.tag === 'ElButton' && textOf(node).trim() === label)
      assert.equal(button.disabled, true)
      button.onClick()
    }
    await flush()
    assert.deepEqual(requests, [{ confirmation_token: 'checked-one' }])
    assert.ok(nodes(root).some(node => node.tag === 'dialog'))
    pending.reject({ isAxiosError: true, response: { status: 500, data: { detail: '删除失败，请重试' } } })
    await flush()
    assert.match(textOf(nodes(root).find(node => node.role === 'alert')), /删除失败，请重试/)
    assert.deepEqual(api.messages, [])
    assert.doesNotMatch(textOf(root), /已删除|跳过/)
    assert.match(textOf(root), /识别影像 1详情/)
    assert.equal(router.currentRoute.value.query.resultId, 'result-1')
    assert.deepEqual(listRequests, [1])
  } finally { close() }
})

test('手写的无效二值直达标识不打开详情，历史列表仍可用', async () => {
  for (const id of ['..', 'other%2F178']) {
    const context = await mount({ url: `/change-history?resultId=binary:${id}` })
    try {
      assert.match(textOf(context.root), /前期影像/)
      assert.ok(!nodes(context.root).some(node => node['aria-label'] === '二值变化检测结果'))
      assert.deepEqual(context.detailRequests, [])
      assert.deepEqual(context.binaryRequests, [])
    } finally { context.close() }
  }
})

test('本人零变化历史仍可下载两种矢量格式，导出失败会显示接口原因并恢复操作', async () => {
  const context = await mount({
    url: '/change-history?mode=binary',
    binaryStatistics: { changed_area_m2: 0, valid_area_m2: 1_000_000, change_ratio: 0 },
    binaryChangedPixels: 0,
  })
  const requests = []
  const message = '缺少原始结果栅格，无法导出矢量'
  api.binaryVector = async options => {
    requests.push(options.params.format)
    if (requests.length === 1) throw {
      isAxiosError: true, response: { data: new Blob([JSON.stringify({ detail: message })]) },
    }
    return new Blob([options.params.format])
  }
  const downloads = []
  const oldDocument = globalThis.document
  globalThis.document = { createElement: () => ({
    click() { downloads.push({ blob: resolveObjectURL(this.href), filename: this.download }) },
  }) }
  try {
    await context.openRow('前期影像')
    assert.match(textOf(context.root), /检测完成，未发现变化（0 个图斑）/)
    const format = nodes(context.root).find(node => node['aria-label'] === '矢量格式')
    const button = nodes(context.root).find(node => node.tag === 'button' && textOf(node).includes('导出矢量'))
    assert.ok(format && button, '零变化历史应提供矢量导出')
    await button.onClick()
    await flush()
    assert.ok(nodes(context.root).some(node => node.role === 'alert' && textOf(node).includes(message)))
    assert.equal(button.disabled, false)
    await button.onClick()
    format.onChange({ target: { value: 'shp' } })
    await button.onClick()
    await flush()
    assert.ok(!textOf(context.root).includes(message))
    assert.deepEqual(requests, ['gpkg', 'gpkg', 'shp'])
    assert.deepEqual(downloads.map(record => record.filename), [
      `binary-change-${binaryTaskId}.gpkg`, `binary-change-${binaryTaskId}.zip`,
    ])
    assert.deepEqual(await Promise.all(downloads.map(record => record.blob.text())), ['gpkg', 'shp'])
  } finally {
    if (oldDocument === undefined) delete globalThis.document
    else globalThis.document = oldDocument
    context.close()
  }
})

test('打开原始栅格已缺失的历史时，详情直接说明无法导出矢量的原因', async () => {
  const message = '缺少原始结果栅格，无法导出矢量'
  const context = await mount({
    url: `/change-history?mode=binary&resultId=binary:${binaryTaskId}`,
    binaryResultError: { isAxiosError: true, response: { data: { message } } },
  })
  try {
    assert.ok(nodes(context.root).some(node => node.role === 'alert' && textOf(node).includes(message)))
    assert.deepEqual(context.binaryRequests, [binaryResultPath])
  } finally { context.close() }
})

test('历史结果的坐标无法用于面积计算时仍可查看黑白图和报告并下载原栅格', async () => {
  const context = await mount({
    url: `/change-history?resultId=binary:${binaryTaskId}`,
    binaryStatistics: { changed_area_m2: null, valid_area_m2: null, change_ratio: null },
  })
  const oldDocument = globalThis.document
  const downloads = []
  globalThis.document = { createElement: () => ({
    click() { downloads.push(resolveObjectURL(this.href)) },
  }) }
  try {
    assert.match(textOf(context.root), /坐标信息无法用于面积计算/)
    assert.doesNotMatch(textOf(context.root), /变化占比\s+0%/)
    const image = nodes(context.root).find(node => node.tag === 'img' && node.alt.startsWith('二值变化图'))
    assert.ok(image, '面积不可用时应保留黑白图')
    assert.equal(await resolveObjectURL(image.src).text(), 'preview')
    const tifButton = nodes(context.root).find(node => node.tag === 'ElButton' && textOf(node).includes('下载 GeoTIFF'))
    await tifButton.onClick()
    assert.equal(await downloads[0].text(), 'raster')
    const frame = await context.openReport()
    assert.equal(await resolveObjectURL(frame.src).text(), 'saved-binary-report')
  } finally {
    if (oldDocument === undefined) delete globalThis.document
    else globalThis.document = oldDocument
    context.close()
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
    const frame = await context.openReport()
    assert.equal(await resolveObjectURL(frame.src).text(), 'original-classification-report')
    assert.deepEqual(context.classificationReportRequests, [{ unit: 'ha' }])
    assert.deepEqual(context.binaryRequests, [])
  } finally { context.close() }
})

test('模型仍有关联时不误报不可用', async () => {
  const context = await mount({ url: '/change-history?resultId=178' })
  try {
    assert.doesNotMatch(textOf(context.root), /原模型不可用/)
  } finally { context.close() }
})

test('分类对比历史两种格式可下载，旧栅格错误以服务端原因提示且可以重试', async () => {
  const context = await mount({ url: '/change-history?resultId=178', modelAvailable: false })
  const message = '缺少原始结果栅格，无法导出矢量'
  const requests = []
  const pending = Promise.withResolvers()
  api.classificationVector = options => {
    assert.equal(options.responseType, 'blob')
    requests.push(options.params.format)
    return requests.length === 1 ? pending.promise : Promise.resolve(new Blob(['vector']))
  }
  const downloads = []
  globalThis.document = { createElement: () => ({ click() { downloads.push(this.download) } }) }
  try {
    const select = nodes(context.root).find(node => node['aria-label'] === '矢量格式')
    const button = nodes(context.root).find(node => node.tag === 'button' && textOf(node).trim() === '导出矢量')
    assert.ok(select && button, '分类历史应提供矢量导出控件')
    button.onClick()
    await flush()
    assert.equal(button.disabled, true)
    assert.equal(select.disabled, true)
    pending.reject({ isAxiosError: true, response: { status: 409, data: new Blob([JSON.stringify({ detail: message })]) } })
    await flush()
    assert.ok(nodes(context.root).some(node => node.role === 'alert' && textOf(node).includes(message)))
    assert.equal(button.disabled, false)
    assert.equal(select.disabled, false)
    assert.deepEqual(downloads, [])

    button.onClick()
    await flush()
    assert.doesNotMatch(textOf(context.root), new RegExp(message))
    select.onChange({ target: { value: 'shp' } })
    button.onClick()
    await flush()
    assert.deepEqual(requests, ['gpkg', 'gpkg', 'shp'])
    assert.deepEqual(downloads, ['classification-change-178.gpkg', 'classification-change-178.zip'])
  } finally {
    delete globalThis.document
    context.close()
  }
})
