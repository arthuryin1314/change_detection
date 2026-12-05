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

const api = { list: null, detail: null }
globalThis.__changeHistoryTest = api
const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true, hmr: false },
  plugins: [{
    name: 'change-history-test', enforce: 'pre',
    async load(id) {
      if (id.endsWith('/utils/request.ts')) return `
        export default { get(url, options = {}) {
          const api = globalThis.__changeHistoryTest
          const { params } = options
          if (url === '/change-results/history/unified') return api.list(params.page, params.page_size, params.mode)
          if (url === '/change-results/history/178') return api.detail(178)
          if (url === '/change-results/history/178/report.pdf') return api.classificationReport(options)
          if (url === '/change-results/history/178/vector') return api.classificationVector(options)
          if (url.startsWith('/binary-change-tasks/')) return api.binary(url, options)
          throw new Error('Unexpected history request: ' + url)
        } }
      `
      if (id.endsWith('/api/images.ts')) return 'export const getImageDetails = () => { throw new Error("unexpected image request") }'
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
  app.component('ElDialog', defineComponent({
    props: { modelValue: Boolean },
    setup(props, { slots }) {
      return () => props.modelValue ? h('dialog', {}, [...slots.default(), ...slots.footer()]) : null
    },
  }))
  app.directive('loading', {})
  app.mount(root)
  await flush()
  return {
    root, router, listRequests, detailRequests, binaryRequests, classificationReportRequests,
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
