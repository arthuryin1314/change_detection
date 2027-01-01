/* eslint vue/one-component-per-file: "off" -- Component integration test with local UI stubs. */
import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createPinia } from 'pinia'
import { defineComponent, h, nextTick } from 'vue'
import { installTestStorage } from '../support/webStorage.mjs'
import { createTestRouter } from '../support/router.mjs'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'

const api = { list: null, detail: null, messages: [], binarySubmissions: [], vectorQuery: null, vectorSubmit: null, vectorDownload: null }
test.beforeEach(context => {
  installTestStorage(context)
  api.vectorQuery = () => null
  api.vectorSubmit = () => { throw new Error('不应提交矢量导出') }
  api.vectorDownload = () => { throw new Error('不应授权下载') }
})
globalThis.__changeHistoryTest = api
const server = await createTestServer({
  ssr: { noExternal: ['element-plus'] },
  server: { hmr: false },
  plugins: [{
    name: 'change-history-test', enforce: 'pre',
    resolveId(id, importer) {
      if (id === 'element-plus' && importer?.endsWith('/ResultHistoryPage.vue')) return '\0history-test:message'
    },
    load(id) {
      if (id === '\0history-test:message') return 'export const ElMessage = options => globalThis.__changeHistoryTest.messages.push(options)'
      if (id.endsWith('/utils/http/request.ts')) return `
        export default { get(url, options = {}) {
          const api = globalThis.__changeHistoryTest
          const { params } = options
          if (url === '/exports/vector') return api.vectorQuery(params)
          if (url === '/exports/pdf/versions') return api.pdfVersions(params)
          if (url === '/exports/pdf') return api.pdfLookup(params, options.signal)
          if (url.startsWith('/exports/pdf/') && url.endsWith('/preview')) return api.pdfPreview(Number(url.split('/')[3]), options)
          if (url === '/identification-results/history') return api.identificationList(params)
          if (url.startsWith('/identification-results/history/')) return api.identificationDetail(url.split('/').at(-1))
          if (url.startsWith('/identification-results/')) return api.identificationTask(url.split('/').at(-1))
          if (url === '/change-results/history/unified') return api.list(params.page, params.page_size, params.mode)
          if (url.startsWith('/change-results/history/')) {
            return api.detail(Number(url.split('/').at(-1)))
          }
          if (url.startsWith('/binary-change-tasks/')) return api.binary(url, options)
          throw new Error('Unexpected history request: ' + url)
        }, post(url, body, options) {
          const api = globalThis.__changeHistoryTest
          if (url === '/exports/vector') return api.vectorSubmit(body)
          if (url === '/exports/pdf') return api.pdfSubmit(body)
          if (url.startsWith('/exports/pdf/') && url.endsWith('/download')) return api.pdfDownload(Number(url.split('/')[3]))
          if (/^\\/exports\\/\\d+\\/download$/.test(url)) return api.vectorDownload(Number(url.split('/')[2]))
          if (url === '/binary-change-tasks') api.binarySubmissions.push(body)
          if (url.startsWith('/binary-change-tasks/') && url.endsWith('/result/check')) return api.binary(url, options)
          if (url === '/identification-results') return api.repairIdentification(body)
          if (url === '/identification-results/history/delete-preview') return api.identificationDeletePreview(body)
          if (url === '/identification-results/history/delete-confirm') return api.identificationDeleteConfirm(body)
          if (url === '/change-results/history/delete-preview') return api.deletePreview(body)
          if (url === '/change-results/history/delete-confirm') return api.deleteConfirm(body)
          if (url === '/change-results/history/178/mapping/regenerate') return api.regenerate(body)
          throw new Error('Unexpected history request: ' + url)
        } }
      `
      if (id.endsWith('/api/image/catalog.ts')) return 'export const getImageDetails = () => { throw new Error("unexpected image request") }'
      if (id.endsWith('/BaseOlMap.vue') || id.endsWith('/ChangeResultVisualization.vue')
        || id.endsWith('/ImagePreviewDialog.vue')) {
        return 'export default { render() { return null } }'
      }
      if (id.endsWith('.vue')) return compileTestComponent(id, 'history-test')
    },
  }],
})
const { default: Page } = await server.ssrLoadModule('/src/views/change/history/index.vue')
const { default: IdentificationPage } = await server.ssrLoadModule('/src/views/identification/history/index.vue')
const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
test.after(async () => { await server.close(); delete globalThis.__changeHistoryTest })

const binaryTaskId = '00000000000000000000000000000178'
const binaryResultPath = `/binary-change-tasks/${binaryTaskId}/result`
const binaryCheckPath = binaryResultPath + '/check'
const user = { id: 7, username: '历史用户', telNum: '13800000000', is_admin: false, phone_verified: true }

function nodes(node) {
  return [node, ...(node.children || []).flatMap(nodes)]
}

function textOf(node) {
  return nodes(node).map(child => child.text).join(' ')
}

function readyPdf(query, id = 42) {
  return {
    ...query, id, task_id: id + 100, status: 'ready', phase: 'READY', progress: 100, reason: null,
    expires_at: new Date(Date.now() + 86_400_000).toISOString(), generated_at: new Date().toISOString(),
    size_bytes: 400, material_changes: [],
    operation: 'initial', base_export_id: null, snapshot_revision: 'original', materials_revision: null,
    can_rebuild: false,
  }
}

async function flush() {
  await setImmediate()
  await nextTick()
}

async function selectAreaUnit(root, unit) {
  const select = nodes(root).find(node => node.tag === 'ElSelect' && node['aria-label'] === '显示单位')
  assert.ok(select, '历史页应有面积单位选择控件')
  select['onUpdate:modelValue'](unit)
  await flush()
}

async function mountPage({ name, path, page, url }) {
  api.messages.length = 0
  api.binarySubmissions.length = 0
  const router = createTestRouter([
    { name, path, component: page },
    { name: 'Identification', path: '/identification', component: { render: () => null } },
    { name: 'BinaryChange', path: '/binary-change', component: { render: () => null } },
  ])
  await router.push(url)
  const root = { children: [] }
  const app = renderer.createApp(page)
  const pinia = createPinia()
  app.use(pinia).use(router)
  const users = useUsersStore(pinia)
  users.startSession({ token: 'history-test-token', userInfo: user }, users.sessionVersion)
  for (const name of ['ElButton', 'ElSelect', 'ElOption', 'ElTag', 'ElAlert', 'ElEmpty', 'ElPagination', 'ElProgress']) {
    app.component(name, defineComponent({ setup(_, { attrs, slots }) {
      return () => h(name, attrs, slots.default ? slots.default() : [])
    } }))
  }
  app.component('ElDialog', defineComponent({
    props: { modelValue: Boolean },
    emits: ['close', 'update:modelValue'],
    setup(props, { emit, slots }) {
      return () => props.modelValue ? h('dialog', {}, [
        h('button', { 'aria-label': '关闭弹窗', onClick: () => { emit('update:modelValue', false); emit('close') } }),
        ...slots.default(), ...(slots.footer?.() ?? []),
      ]) : null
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
    source: { image: { id: index, name: `识别影像 ${index}` }, model: { id: 145, name: '识别模型' } },
  }
}

test('共用识别成果从来源任务进入历史时，回到原任务前核对该来源提交号', async () => {
  const row = identificationRow(7)
  const resultId = row.result_id
  const requestId = '98f3af52-040e-49c4-be5e-eb451f992a51'
  const queries = []
  api.identificationList = async () => ({ items: [row], total: 1, page: 1, page_size: 20 })
  api.identificationDetail = async () => ({ ...identificationDetail(row), task_id: 10 })
  api.identificationTask = async id => {
    queries.push(id)
    return {
      request_id: id, result_id: resultId, status: 'SUCCEEDED',
      task_id: 11, attempt_no: 2, current_attempt_no: 2, latest_request_id: id, latest_result_id: resultId,
      source_image_id: 7, source_model_id: 145, image_content_version: '1'.repeat(32),
      image_content_sha256: 'a'.repeat(64), updated_at: '2026-12-30T02:10:00Z',
    }
  }
  const context = await mountIdentification(`/identification-history?resultId=${resultId}&sourceResult=${resultId}&sourceRequest=${requestId}`)
  try {
    await clickButton(context.root, '回到原任务')
    assert.deepEqual(queries, [requestId])
    assert.equal(context.router.currentRoute.value.name, 'Identification')
    assert.deepEqual(context.router.currentRoute.value.query, { task: '11' })
  } finally { context.close() }
})

function identificationDetail(row) {
  return {
    ...row, source_image_id: row.source.image.id, image_content_sha256: 'image-hash',
    render_status: 'UNAVAILABLE', render_grid: null,
    classes: [{ id: 0, name: '耕地' }], class_area_m2: [12_000],
  }
}

test('同内容的两条单期识别记录各自显示影像编号、拍摄日期和办理时的模型资料', async () => {
  const first = identificationRow(1)
  const second = identificationRow(2)
  first.source.image.capture_date = '2025-04-15'
  second.source.image.capture_date = '2026-02-03'
  second.source.image.satellite = '高分二号'
  second.source.image.resolution = null
  second.source.image.resolution_x = '0.8000'
  second.source.image.resolution_y = '1.2000'
  second.source.model.version = '2.1.0'
  api.identificationList = async () => ({ items: [first, second], total: 2, page: 1, page_size: 20 })
  api.identificationDetail = async id => identificationDetail(id === first.result_id ? first : second)
  const context = await mountIdentification()
  try {
    assert.match(textOf(context.root), /识别影像 1.*影像编号：1.*2025-04-15/s)
    assert.match(textOf(context.root), /识别影像 2.*影像编号：2.*2026-02-03/s)
    const row = nodes(context.root).find(node => node.tag === 'button' && /识别影像 2/.test(textOf(node)))
    assert.ok(row)
    row.onClick()
    await flush()
    assert.equal(context.router.currentRoute.value.query.resultId, 'result-2')
    const detail = nodes(context.root).find(node => node.tag === 'article' && node.class === 'detail-panel')
    assert.match(textOf(detail), /识别影像 2.*影像编号\s+2.*拍摄日期\s+2026-02-03/s)
    assert.match(textOf(detail), /识别模型.*2\.1\.0/s)
    assert.match(textOf(detail), /高分二号/)
    assert.match(textOf(detail), /0\.8 × 1\.2 米\/像素/)
    assert.doesNotMatch(textOf(detail), /2025-04-15/)
  } finally { context.close() }
})

test('单期历史保留已知面积，只在确认缺件后提供识别处理入口', async () => {
  const row = identificationRow(3)
  row.source.model.version_id = 16
  const requests = []
  const repairs = []
  const repairChecks = []
  const reads = []
  const repairReply = Promise.withResolvers()
  let artifactCheck = { status: 'BUSY', missing: [] }
  let sourceImageId = row.source.image.id
  api.identificationList = async () => ({ items: [row], total: 1, page: 1, page_size: 20 })
  api.repairIdentification = async body => {
    repairs.push(body)
    return { result_id: 'repair-1', status: 'PROCESSING', task_status: 'QUEUED' }
  }
  api.identificationTask = async id => {
    repairChecks.push(id)
    reads.push(['repair', id])
    await repairReply.promise
    return { result_id: id, status: 'FAILED', failure: { code: 'MODEL_UNAVAILABLE', message: '原模型版本暂时不可用' } }
  }
  api.identificationDetail = async id => {
    requests.push(id)
    reads.push(['history', id])
    return { ...identificationDetail(row), source_image_id: sourceImageId, render_status: artifactCheck.status, artifact_check: artifactCheck }
  }
  const context = await mountIdentification('/identification-history?resultId=result-3')
  try {
    assert.match(textOf(context.root), /暂时.*请.*核对/s)
    assert.match(textOf(context.root), /1\.2 公顷/)
    assert.doesNotMatch(textOf(context.root), /已确认缺失|补回缺失文件/)

    artifactCheck = { status: 'UNVERIFIED', missing: [] }
    await clickButton(context.root, '刷新')
    assert.match(textOf(context.root), /待核实.*1\.2 公顷/s)
    assert.doesNotMatch(textOf(context.root), /已确认缺失|补回缺失文件/)

    artifactCheck = { status: 'MISSING', missing: ['valid_mask.tif'] }
    await clickButton(context.root, '刷新')
    assert.match(textOf(context.root), /已确认缺失.*有效范围掩膜.*1\.2 公顷/s)
    assert.deepEqual(repairs, [])
    await clickButton(context.root, '补回缺失文件')
    assert.match(textOf(context.root), /补件任务已提交.*1\.2 公顷/s)
    assert.equal(context.router.currentRoute.value.query.resultId, 'result-3')
    assert.deepEqual(repairs, [{ image_id: 3, model_id: 145, repair_result_id: 'result-3' }])
    assert.deepEqual(requests, ['result-3', 'result-3', 'result-3'])
    await clickButton(context.root, '刷新')
    const refresh = nodes(context.root).find(node => node.tag === 'ElButton' && textOf(node).trim() === '刷新')
    assert.ok(refresh?.disabled)
    refresh.onClick()
    await flush()
    assert.deepEqual(repairChecks, ['repair-1'])
    assert.equal(reads.at(-1)[0], 'repair')
    repairReply.resolve()
    await flush()
    assert.deepEqual(reads.slice(-2), [['repair', 'repair-1'], ['history', 'result-3']])
    assert.match(textOf(context.root), /原模型版本暂时不可用.*1\.2 公顷/s)
    await clickButton(context.root, '补回缺失文件')
    assert.equal(repairs.length, 2)
    sourceImageId = null
    await clickButton(context.root, '刷新')
    assert.match(textOf(context.root), /影像编号\s+3.*1\.2 公顷/s)
    assert.doesNotMatch(textOf(context.root), /补回缺失文件/)
  } finally { context.close() }
})

test('同一账号在识别历史选择的面积单位用于分类变化和二值变化历史', async () => {
  const row = identificationRow(1)
  const requests = []
  api.identificationList = async () => ({ items: [row], total: 1, page: 1, page_size: 20 })
  api.identificationDetail = async id => {
    requests.push(id)
    return identificationDetail(row)
  }
  const identification = await mountIdentification('/identification-history?resultId=result-1')
  try {
    assert.match(textOf(identification.root), /1\.2 公顷/)
    await selectAreaUnit(identification.root, 'm2')
    assert.match(textOf(identification.root), /12,000 平方米/)
    assert.deepEqual(requests, ['result-1'])
  } finally { identification.close() }

  const changes = await mount({
    url: '/change-history?resultId=178',
    binaryStatistics: { changed_area_m2: 0.004, valid_area_m2: 1_000_000, change_ratio: 0.000000004 },
  })
  try {
    assert.match(textOf(changes.root), /共同有效面积 123 平方米/)
    await changes.openRow('前期影像')
    assert.match(textOf(changes.root), /变化面积\s+<0\.01 平方米/)
    await selectAreaUnit(changes.root, 'km2')
    assert.match(textOf(changes.root), /变化面积\s+<0\.0001 平方公里/)
    assert.match(textOf(changes.root), /两期共同有效面积\s+1 平方公里/)
    assert.deepEqual(changes.detailRequests, [178])
    assert.deepEqual(changes.binaryRequests, [binaryResultPath, binaryResultPath + '/preview'])
  } finally { changes.close() }
})

function referenced(resultId, referenceId) {
  return {
    result_id: resultId, reason: 'REFERENCED',
    references: [{ result_id: referenceId, before_image_name: '一期影像', after_image_name: '二期影像' }],
  }
}

async function mount({
  url = '/change-history',
  modelAvailable = true,
  classificationCount = 1,
  binaryStatistics = { changed_area_m2: 80_000, valid_area_m2: 1_000_000, change_ratio: 0.08 },
  binaryChangedPixels = 2,
  binaryRaster = {},
  binaryResultError = null,
  binaryPreviewError = null,
  mappingStatus,
  transitionRaster,
} = {}) {
  const source = { image: { id: 1, name: '历史影像' }, model: { id: 145, name: '历史模型' } }
  const snapshot = {
    source_image_id: 1, source_model_id: modelAvailable ? 145 : null, source,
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
  if (mappingStatus !== undefined) {
    const names = ['耕地', '林地', '草地', '水域', '建设用地', '未利用地']
    Object.assign(detail, {
      matrix_status: 'READY', mapping_status: mappingStatus,
      status: ['FAILED', 'STOPPED'].includes(mappingStatus) ? 'FAILED'
        : ['LEGACY_NO_MAP', 'UNVERIFIED', 'SUCCEEDED'].includes(mappingStatus) ? 'SUCCEEDED' : 'PROCESSING',
      artifacts: transitionRaster === undefined ? null : { transition_geotiff: transitionRaster },
      before: { ...snapshot, result_id: 'before', identity_sha256: 'before-identity' },
      after: { ...snapshot, result_id: 'after', identity_sha256: 'after-identity' },
      classes: names.map((name, id) => ({ id, name })),
      matrix_m2: names.map((_, row) => names.map((_, column) => row === 0 && column === 4 ? 123 : 0)),
    })
  }
  const classification = {
    mode: 'classification', result_id: 178, model_available: modelAvailable, result_status: 'AVAILABLE',
    mapping_status: mappingStatus,
    completed_at: completedAt,
    source: {
      before: { name: '历史影像', capture_date: null }, after: { name: '历史影像', capture_date: null },
      model: { name: '历史模型' },
    },
  }
  const earlierRows = Array.from({ length: classificationCount - 1 }, (_, index) => ({
    ...classification, result_id: index + 1,
    source: {
      ...classification.source,
      before: { name: `历史列表影像 ${index + 1}`, capture_date: null },
    },
  }))
  const classifications = [...earlierRows, classification]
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
  const reportQueries = []
  const reportSubmissions = []
  const pdfFiles = new Map()
  api.pdfVersions = async query => {
    const item = pdfFiles.get(query.unit)
    if (item === undefined) return []
    reportQueries.push(query)
    return [item]
  }
  api.pdfLookup = async query => {
    reportQueries.push(query)
    return pdfFiles.get(query.unit) ?? null
  }
  api.pdfSubmit = async query => {
    reportSubmissions.push(query)
    const saved = pdfFiles.get(query.unit)
    if (saved !== undefined) return { ...saved, created: false }
    const item = readyPdf(query, 40 + reportSubmissions.length)
    pdfFiles.set(query.unit, item)
    return { ...item, created: true }
  }
  api.pdfPreview = async (id, options) => {
    assert.equal(options.responseType, 'blob')
    const report = [...pdfFiles.values()].find(item => item.id === id)
    assert.ok(report, '应以已保存的报告编号预览')
    return new Blob([report.source === 'binary_change' ? 'saved-binary-report' : `classification-report-${report.unit}`],
      { type: 'application/pdf' })
  }
  api.pdfDownload = async id => ({ url: `/api/exports/pdf/${id}/download/file/saved` })
  api.list = async (page, pageSize, mode) => {
    listRequests.push({ page, mode })
    const rows = mode === 'classification'
      ? classifications
      : mode === 'binary' ? [binary] : [...classifications, binary]
    const offset = (page - 1) * pageSize
    const items = rows.slice(offset, offset + pageSize)
    return { items, total: rows.length, page, page_size: pageSize }
  }
  api.detail = async id => {
    detailRequests.push(id)
    assert.equal(id, 178)
    return detail
  }
  api.binary = async (url, options) => {
    binaryRequests.push(url)
    if (url === binaryResultPath || url === binaryCheckPath) {
      if (binaryResultError !== null) throw binaryResultError
      return {
        task_id: binaryTaskId, status: 'SUCCEEDED',
        source: { ...binary.source, model: { ...binary.source.model, version: '旧版本 v1.0', threshold: 0.5 } },
        changed_pixels: binaryChangedPixels, ...binaryStatistics,
        artifact: { width: 5, height: 8, crs: 'EPSG:4528', valid_pixels: 31, nodata: 255 },
        raster_status: 'available', raster_message: null,
        raster_url: '/api' + binaryResultPath + '/raster',
        preview_url: '/api' + binaryResultPath + '/preview',
        report_url: '/api' + binaryResultPath + '/report.pdf',
        ...binaryRaster,
      }
    }
    assert.equal(options.responseType, 'blob')
    if (url === binaryResultPath + '/preview') {
      if (binaryPreviewError !== null) throw binaryPreviewError
      return new Blob(['preview'], { type: 'image/png' })
    }
    if (url === binaryResultPath + '/raster') return new Blob(['raster'], { type: 'image/tiff' })
    assert.fail(`Unexpected binary request: ${url}`)
  }
  const { root, router, close } = await mountPage({ name: 'ChangeHistory', path: '/change-history', page: Page, url })
  return {
    root, router, listRequests, detailRequests, binaryRequests, reportQueries, reportSubmissions, pdfFiles,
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
      await clickButton(root, '导出 PDF')
      await clickButton(root, '预览 PDF')
      const frame = nodes(root).find(node => node.tag === 'iframe')
      assert.ok(frame, '历史报告应在弹窗中预览')
      return frame
    },
  }
}

test('统一历史保留筛选模式，二值详情使用已保存结果预览和下载 PDF', async () => {
  const context = await mount({ url: '/change-history?page=2', classificationCount: 21 })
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
      click() { downloads.push(this.href) },
    }) }
    try {
      await clickButton(context.root, '下载 PDF')
      assert.deepEqual(downloads, ['/api/exports/pdf/41/download/file/saved'])
      assert.equal(await resolveObjectURL(frame.src).text(), 'saved-binary-report')
    } finally {
      if (oldDocument === undefined) delete globalThis.document
      else globalThis.document = oldDocument
    }
    assert.deepEqual(context.binaryRequests, [binaryResultPath, binaryResultPath + '/preview'])
    assert.deepEqual(context.reportSubmissions, [{ source: 'binary_change', result_id: binaryTaskId, unit: 'ha' }])

    context.router.back()
    await flush()
    assert.equal(context.router.currentRoute.value.query.mode, 'binary')
    assert.ok(!nodes(context.root).some(node => node['aria-label'] === '二值变化检测结果'))
    assert.equal(resolveObjectURL(frame.src), undefined)
    await context.selectMode('all')
    nodes(context.root).find(node => node.tag === 'ElPagination').onCurrentChange(2)
    await flush()
    await context.openRow('历史影像')
    assert.deepEqual(context.detailRequests, [178])
    assert.match(textOf(context.root), /地物变化转移矩阵/)
    assert.ok(!nodes(context.root).some(node => node['aria-label'] === '二值变化检测结果'))
  } finally { context.close() }
})

test('分类历史显示原报告差异，只有再次确认才另存更新版，随后仍能选原版预览', async () => {
  const context = await mount()
  try {
    const query = { source: 'classification_change', result_id: '178', unit: 'ha' }
    const original = {
      ...readyPdf(query, 41), materials_revision: 'confirmed-current',
      material_changes: [
        { period: 'before', field: 'name', label: '影像名称', before: '原影像名', after: '新影像名' },
        { period: 'after', field: 'capture_date', label: '拍摄日期', before: '2026-07-15', after: '2026-08-15' },
      ],
    }
    const updated = {
      ...readyPdf(query, 42), operation: 'update', base_export_id: 41, snapshot_revision: 'confirmed-current',
    }
    let files = [original]
    const requests = []
    api.pdfVersions = async () => files
    api.pdfSubmit = async payload => {
      requests.push(payload)
      files = [updated, original]
      return { ...updated, created: true }
    }
    api.pdfPreview = async id => new Blob([id === 41 ? 'original-pdf' : 'updated-pdf'], { type: 'application/pdf' })

    await context.openRow('历史影像')
    await clickButton(context.root, '导出 PDF')
    const text = () => textOf(context.root)
    assert.match(text(), /影像资料已修改.*原影像名.*新影像名.*2026-07-15.*2026-08-15/s)
    assert.equal(nodes(context.root).find(node => node['aria-label'] === '报告单位').modelValue, 'ha')
    assert.match(text(), /生成时间/)
    await clickButton(context.root, '另存更新版')
    await clickButton(context.root, '取消')
    assert.deepEqual(requests, [])
    await clickButton(context.root, '另存更新版')
    await clickButton(context.root, '确认另存更新版')
    assert.deepEqual(requests, [{
      ...query, operation: 'update', base_export_id: 41, materials_revision: 'confirmed-current',
    }])
    await clickButton(context.root, '预览 PDF')
    assert.equal(await resolveObjectURL(nodes(context.root).find(node => node.tag === 'iframe').src).text(), 'updated-pdf')
    const select = nodes(context.root).find(node => node['aria-label'] === '报告版本')
    select['onUpdate:modelValue'](41)
    await flush()
    await clickButton(context.root, '预览 PDF')
    assert.equal(await resolveObjectURL(nodes(context.root).find(node => node.tag === 'iframe').src).text(), 'original-pdf')
  } finally {
    context.close()
  }
})

test('二值报告重建指出缺少的原资料，同单位完好版仍可预览，补齐后显示重建时间', async () => {
  const context = await mount()
  try {
    const query = { source: 'binary_change', result_id: binaryTaskId, unit: 'ha' }
    const original = readyPdf(query, 41)
    const damaged = {
      ...readyPdf(query, 42), operation: 'update', base_export_id: 41, status: 'unavailable', can_rebuild: true,
    }
    const rebuilt = { ...readyPdf(query, 43), operation: 'rebuild', base_export_id: 42 }
    let files = [damaged, original]
    let sourceMissing = true
    const requests = []
    api.pdfVersions = async () => files
    api.pdfSubmit = async payload => {
      requests.push(payload)
      if (sourceMissing) {
        throw {
          isAxiosError: true,
          response: { status: 409, data: { code: 409, message: '报告缺少原资料。', data: {
            error_code: 'REPORT_ITEMS_MISSING', missing_items: [{ period: 'before', resource: 'original' }],
          } } },
        }
      }
      files = [rebuilt, damaged, original]
      return { ...rebuilt, created: true }
    }
    api.pdfPreview = async id => new Blob([id === 41 ? 'original-pdf' : 'rebuilt-pdf'], { type: 'application/pdf' })

    await context.openRow('前期影像')
    await clickButton(context.root, '导出 PDF')
    const text = () => textOf(context.root)
    assert.match(text(), /PDF 文件缺失或损坏/)
    await clickButton(context.root, '按原资料重建')
    assert.match(text(), /更新版 #42 受理时固定的资料重建/)
    await clickButton(context.root, '确认按原资料重建')
    assert.match(nodes(context.root).find(node => node.tag === 'ElAlert').title, /变化前原图/)
    const select = nodes(context.root).find(node => node['aria-label'] === '报告版本')
    select['onUpdate:modelValue'](41)
    await flush()
    assert.ok(!nodes(context.root).some(node => node.tag === 'ElAlert' && node.title.includes('变化前原图')))
    await clickButton(context.root, '预览 PDF')
    assert.equal(await resolveObjectURL(nodes(context.root).find(node => node.tag === 'iframe').src).text(), 'original-pdf')

    sourceMissing = false
    select['onUpdate:modelValue'](42)
    await flush()
    await clickButton(context.root, '按原资料重建')
    await clickButton(context.root, '确认按原资料重建')
    assert.deepEqual(requests, Array(2).fill({ ...query, operation: 'rebuild', base_export_id: 42 }))
    const chosen = nodes(context.root).find(node => node['aria-label'] === '报告版本')
    assert.equal(chosen['model-value'], 43)
    assert.match(nodes(chosen).find(node => node.value === 43).label, /重建版 #43/)
    assert.match(text(), /源报告 更新版 #42.*重建生成时间/s)
    await clickButton(context.root, '预览 PDF')
    const times = nodes(context.root).filter(node => node.tag === 'time')
    assert.ok(times.some(node => node.datetime === rebuilt.generated_at))
    assert.equal(await resolveObjectURL(nodes(context.root).find(node => node.tag === 'iframe').src).text(), 'rebuilt-pdf')
  } finally {
    context.close()
  }
})

test('分类对比旧链接可在第二页直达详情、刷新和返回列表，翻页保留模式', async () => {
  const context = await mount({
    url: '/change-history?page=2&mode=classification&resultId=178', classificationCount: 21,
  })
  try {
    assert.match(textOf(context.root), /地物变化转移矩阵/)
    await clickButton(context.root, '刷新')
    assert.match(textOf(context.root), /地物变化转移矩阵/)
    assert.deepEqual(context.detailRequests, [178, 178])
    assert.deepEqual(context.listRequests, [{ page: 2, mode: 'classification' }])

    await clickButton(context.root, '返回列表')
    assert.deepEqual(context.router.currentRoute.value.query, { page: '2', mode: 'classification' })
    assert.doesNotMatch(textOf(context.root), /地物变化转移矩阵/)
    nodes(context.root).find(node => node.tag === 'ElPagination').onCurrentChange(1)
    await flush()
    assert.deepEqual(context.router.currentRoute.value.query, { page: '1', mode: 'classification' })
    assert.match(textOf(context.root), /历史列表影像 20/)
    assert.doesNotMatch(textOf(context.root), /历史影像 → 历史影像/)
    assert.deepEqual(context.listRequests, [
      { page: 2, mode: 'classification' }, { page: 1, mode: 'classification' },
    ])
  } finally { context.close() }
})

test('全部与仅二值模式均将二值历史标为已完成，打开详情前不检查文件', async () => {
  const context = await mount()
  try {
    const assertBinaryCompleted = () => {
      const row = nodes(context.root).find(node =>
        node.tag === 'button' && textOf(node).includes('前期影像'))
      assert.match(textOf(row), /已完成/)
      assert.doesNotMatch(textOf(row), /可查看/)
    }
    assertBinaryCompleted()
    assert.match(textOf(context.root), /可查看/)
    await context.selectMode('binary')
    assertBinaryCompleted()
    assert.doesNotMatch(textOf(context.root), /历史影像/)
    assert.deepEqual(context.listRequests, [{ page: 1, mode: null }, { page: 1, mode: 'binary' }])
    assert.deepEqual(context.binaryRequests, [])
  } finally { context.close() }
})

test('删除影响按来源列出各面积单位和版本，并可取消', async () => {
  const context = await mount()
  const binaryId = `binary:${binaryTaskId}`
  let confirmations = 0
  api.deletePreview = async body => {
    assert.deepEqual(body, { result_ids: [178, binaryId] })
    return {
      deletable_ids: [178, binaryId], excluded: [], confirmation_token: 'two-sources',
      impacts: [
        { result_id: 178, kind: 'pdf_report', action: 'delete', id: 31, unit: 'ha', operation: 'initial' },
        { result_id: 178, kind: 'pdf_report', action: 'delete', id: 32, unit: 'ha', operation: 'update' },
        { result_id: 178, kind: 'pdf_report', action: 'delete', id: 33, unit: 'm2', operation: 'rebuild' },
        { result_id: 178, kind: 'pdf_report', action: 'stop', id: 34, unit: 'km2', operation: 'initial', status: 'running' },
        { result_id: 178, kind: 'pdf_report', action: 'stop', unit: 'm2', status: 'running' },
        { result_id: 178, kind: 'change_mapping', action: 'stop', id: 'af17e23c-9978-4896-b54a-ce1dd795ad3b' },
        { result_id: 178, kind: 'change_zip', action: 'delete', id: 36 },
        { result_id: 178, kind: 'classification_source', action: 'keep', id: '3047b7a5-361f-4e64-9146-8a7976bbcbd8' },
        { result_id: 178, kind: 'result_artifact', action: 'delete', id: 'transition.tif', name: 'transition.tif' },
        { result_id: binaryId, kind: 'vector_export', action: 'delete', id: 37, format: 'gpkg' },
        { result_id: binaryId, kind: 'binary_repair', action: 'stop', id: 38 },
        { result_id: binaryId, kind: 'binary_raster', action: 'delete', id: 39 },
      ],
    }
  }
  api.deleteConfirm = async () => { confirmations += 1 }
  try {
    await check(context.root, '全选本页')
    await clickButton(context.root, '查看可删除的记录')
    const dialog = nodes(context.root).find(node => node.tag === 'dialog')
    assert.match(textOf(dialog), /已选 2 条，可删除 2 条/)
    assert.match(textOf(dialog), /删除 3 份 PDF 报告.*停止 2 项 PDF 生成/)
    const sources = nodes(dialog).filter(node => node.tag === 'section')
    assert.equal(sources.length, 2)
    const classification = textOf(sources[0])
    const binary = textOf(sources[1])
    assert.match(classification, /历史影像.*地物分类对比/)
    assert.match(classification, /删除.*PDF 报告.*公顷.*原版.*#31/)
    assert.match(classification, /删除.*PDF 报告.*公顷.*更新版.*#32/)
    assert.match(classification, /删除.*PDF 报告.*平方米.*重建版.*#33/)
    assert.match(classification, /停止.*PDF 报告.*平方公里.*#34/)
    assert.match(classification, /停止 PDF 报告 · 平方米/)
    assert.match(classification, /停止.*分类制图/)
    assert.match(classification, /删除.*ZIP 打包/)
    assert.match(classification, /保留.*共享识别成果/)
    assert.match(classification, /删除.*转移栅格/)
    assert.doesNotMatch(classification, /af17e23c|3047b7a5|transition\.tif/)
    assert.match(binary, /前期影像.*二值变化检测/)
    assert.match(binary, /删除.*矢量导出.*GeoPackage.*#37/)
    assert.match(binary, /停止.*二值成果修复/)
    assert.match(binary, /删除.*二值成果栅格/)
    assert.doesNotMatch(binary, /PDF 报告/)
    await clickButton(context.root, '取消')
    assert.ok(!nodes(context.root).some(node => node.tag === 'dialog'))
    assert.equal(confirmations, 0)
  } finally { context.close() }
})

test('混合变化历史仍可预览并删除文件不可用的二值结果与分类对比结果', async () => {
  const context = await mount({
    binaryResultError: {
      isAxiosError: true,
      response: { status: 409, data: { message: '二值变化检测结果文件缺失或损坏，请重新提交' } },
    },
  })
  const selectedIds = [178, `binary:${binaryTaskId}`]
  const requests = []
  const confirmRequests = []
  const list = api.list
  api.deletePreview = async body => {
    requests.push(body)
    return { deletable_ids: selectedIds, excluded: [], impacts: [], confirmation_token: 'preview-mixed' }
  }
  api.deleteConfirm = async body => {
    confirmRequests.push(body)
    api.list = async (...args) => ({ ...await list(...args), items: [], total: 0 })
    return { deleted_ids: selectedIds, skipped: [] }
  }
  try {
    await context.openRow('前期影像')
    assert.equal(context.router.currentRoute.value.query.resultId, `binary:${binaryTaskId}`)
    assert.match(textOf(context.root), /结果文件缺失或损坏/)
    await check(context.root, '全选本页')
    await clickButton(context.root, '查看可删除的记录')
    assert.deepEqual(requests, [{ result_ids: selectedIds }])
    const dialog = nodes(context.root).find(node => node.tag === 'dialog')
    assert.match(textOf(dialog), /可删除 2 条/)
    assert.match(textOf(dialog), /历史影像/)
    assert.match(textOf(dialog), /前期影像/)
    await clickButton(context.root, '确认删除 2 条')
    assert.deepEqual(confirmRequests, [{ confirmation_token: 'preview-mixed' }])
    assert.equal(context.router.currentRoute.value.query.resultId, undefined)
    assert.doesNotMatch(textOf(context.root), /历史影像|前期影像|缺失或损坏/)
    assert.equal(api.messages.length, 1)
    assert.equal(api.messages[0].type, 'success')
    assert.match(messageText(api.messages[0]), /已删除 2 条。/)
    assert.doesNotMatch(textOf(context.root), /已删除|跳过/)
    assert.deepEqual(context.listRequests, [{ page: 1, mode: null }, { page: 1, mode: null }])
    assert.deepEqual(context.binaryRequests, [binaryResultPath])
    assert.deepEqual(context.detailRequests, [])
  } finally { context.close() }
})

for (const errorCode of ['BINARY_REPAIR_DELETE_PREVIEW_CHANGED', 'PDF_REPORT_DELETE_PREVIEW_CHANGED']) {
  test(`删除二值历史时核对修复和 PDF，删除范围变化后重新确认（${errorCode}）`, async () => {
    const context = await mount({ url: '/change-history?mode=binary' })
    const id = `binary:${binaryTaskId}`
    const previews = []
    const confirmations = []
    const list = api.list
    api.deletePreview = async body => {
      previews.push(body)
      const changed = previews.length > 1
      return {
        deletable_ids: [id], excluded: [], confirmation_token: changed ? 'new-preview' : 'earlier-preview',
        impacts: changed ? [
          { result_id: id, kind: 'binary_repair', action: 'stop', id: 1 },
          { result_id: id, kind: 'binary_raster', action: 'delete' },
          { result_id: id, kind: 'pdf_report', action: 'stop', id: 2, unit: 'm2', operation: 'initial' },
          { result_id: id, kind: 'pdf_report', action: 'delete', id: 3, unit: 'ha', operation: 'initial' },
        ] : [],
      }
    }
    api.deleteConfirm = async body => {
      confirmations.push(body)
      if (body.confirmation_token === 'earlier-preview') {
        throw { isAxiosError: true, response: { status: 409, data: { code: 409,
          message: '删除范围已变化，请重新核对', data: { error_code: errorCode },
        } } }
      }
      api.list = async (...args) => ({ ...await list(...args), items: [], total: 0 })
      return { deleted_ids: [id], skipped: [] }
    }
    const dialog = () => nodes(context.root).find(node => node.tag === 'dialog')
    try {
      await check(context.root, '选择 前期影像 → 后期影像')
      await clickButton(context.root, '查看可删除的记录')
      assert.doesNotMatch(textOf(dialog()), /将停止|成果栅格文件/)
      await clickButton(context.root, '确认删除 1 条')
      assert.match(textOf(dialog()), /删除影响范围已变化.*尚未删除任何记录/)
      assert.doesNotMatch(textOf(dialog()), /确认删除 1 条/)
      assert.deepEqual(api.messages, [])

      await clickButton(context.root, '重新核对删除范围')
      assert.deepEqual(previews, [{ result_ids: [id] }, { result_ids: [id] }])
      assert.match(textOf(dialog()), /停止.*二值成果修复/)
      assert.match(textOf(dialog()), /删除.*二值成果栅格/)
      assert.match(textOf(dialog()), /停止.*PDF 报告.*平方米.*#2/)
      assert.match(textOf(dialog()), /删除.*PDF 报告.*公顷.*#3/)
      assert.deepEqual(confirmations, [{ confirmation_token: 'earlier-preview' }])
      await clickButton(context.root, '确认删除 1 条')
      assert.deepEqual(confirmations, [{ confirmation_token: 'earlier-preview' }, { confirmation_token: 'new-preview' }])
      assert.doesNotMatch(textOf(context.root), /前期影像/)
    } finally { context.close() }
  })
}

test('预览后新受理的矢量导出需要按更新的范围再次确认', async () => {
  const context = await mount()
  const preview = { deletable_ids: [178], excluded: [], impacts: [], confirmation_token: 'first-review' }
  let reads = 0
  const confirmations = []
  const list = api.list
  api.deletePreview = async () => { reads += 1; return preview }
  api.deleteConfirm = async body => {
    confirmations.push(body.confirmation_token)
    if (body.confirmation_token === 'first-review') {
      throw { isAxiosError: true, response: { status: 409, data: { code: 409,
        data: {
          error_code: 'HISTORY_DELETE_PREVIEW_CHANGED',
          preview: { ...preview, confirmation_token: 'next-review', impacts: [
            { result_id: 178, kind: 'vector_export', action: 'stop', id: 84, status: 'queued', format: 'shp' },
          ] },
        },
      } } }
    }
    api.list = async (...args) => {
      const page = await list(...args)
      const items = page.items.filter(row => row.mode === 'binary')
      return { ...page, items, total: items.length }
    }
    return { deleted_ids: [178], skipped: [] }
  }
  const dialog = () => nodes(context.root).find(node => node.tag === 'dialog')
  try {
    await check(context.root, '选择 历史影像 → 历史影像')
    await clickButton(context.root, '查看可删除的记录')
    assert.doesNotMatch(textOf(dialog()), /矢量导出/)
    await clickButton(context.root, '确认删除 1 条')
    assert.match(textOf(dialog()), /删除影响范围已变化.*尚未删除任何记录/)
    assert.match(textOf(dialog()), /停止.*矢量导出.*Shapefile ZIP.*#84/)
    assert.deepEqual(confirmations, ['first-review'])
    assert.deepEqual(api.messages, [])
    assert.equal(reads, 1)
    await clickButton(context.root, '确认删除 1 条')
    assert.deepEqual(confirmations, ['first-review', 'next-review'])
    assert.doesNotMatch(textOf(context.root), /历史影像/)
  } finally { context.close() }
})

test('混合变化历史只勾选分类对比时，二值结果仍可查看', async () => {
  const context = await mount()
  const requests = []
  const list = api.list
  api.deletePreview = async body => {
    requests.push(body)
    return { deletable_ids: [178], excluded: [], impacts: [], confirmation_token: 'preview-classification' }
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
    await clickButton(context.root, '查看可删除的记录')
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

test('检查可删除记录时断网，用户保留选择并可再次检查，期间没有删除请求', async () => {
  const context = await mount()
  const previews = []
  let deletions = 0
  api.deletePreview = async body => {
    previews.push(body)
    if (previews.length === 1) throw { isAxiosError: true, code: 'ERR_NETWORK', config: { method: 'post' } }
    return { deletable_ids: [178], excluded: [], impacts: [], confirmation_token: 'reviewed' }
  }
  api.deleteConfirm = async () => { deletions += 1 }
  try {
    await check(context.root, '选择 历史影像 → 历史影像')
    await clickButton(context.root, '查看可删除的记录')
    const dialog = nodes(context.root).find(node => node.tag === 'dialog')
    assert.match(textOf(dialog), /网络连接中断.*尚未删除任何记录.*查看可删除的记录/)
    assert.doesNotMatch(textOf(dialog), /无法确认|核对结果/)
    await clickButton(context.root, '关闭')
    await clickButton(context.root, '查看可删除的记录')
    assert.match(textOf(nodes(context.root).find(node => node.tag === 'dialog')), /确认前不会删除任何记录/)
    assert.deepEqual(previews, [{ result_ids: [178] }, { result_ids: [178] }])
    assert.equal(deletions, 0)
  } finally { context.close() }
})

test('识别历史从勾选 5 条中只确认预览的 3 条，实际删 2 条并刷新跳过的详情', async () => {
  const initialRows = [1, 2, 3, 4, 5].map(identificationRow)
  let rows = initialRows
  const detailRequests = []
  api.identificationList = async ({ page, page_size }) => ({ items: rows, total: rows.length, page, page_size })
  api.identificationDetail = async id => {
    detailRequests.push(id)
    return identificationDetail(rows.find(row => row.result_id === id))
  }
  api.identificationDeletePreview = async body => {
    assert.deepEqual(body, { result_ids: ['result-1', 'result-2', 'result-3', 'result-4', 'result-5'] })
    return {
      confirmation_token: 'only-1-2-3', deletable_ids: ['result-1', 'result-2', 'result-3'], impacts: [],
      excluded: [referenced('result-4', 104), { result_id: 'result-5', reason: 'CANCELLED_TASK', references: [] }],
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
    await clickButton(root, '查看可删除的记录')
    const dialog = nodes(root).find(node => node.tag === 'dialog')
    assert.match(textOf(dialog), /已选 5 条/)
    assert.match(textOf(dialog), /可删除 3 条/)
    assert.match(textOf(dialog), /有 2 条不能删除/)
    assert.match(textOf(dialog), /其中 1 条仍用于分类对比/)
    assert.match(textOf(dialog), /仍用于分类对比，暂时不能删除/)
    assert.match(textOf(dialog), /对比 #104/)
    assert.match(textOf(dialog), /识别影像 5.*我的任务.*移除关联的已取消记录/)
    await clickButton(root, '确认删除 3 条')
    assert.equal(api.messages.length, 1)
    assert.equal(api.messages[0].type, 'warning')
    const message = messageText(api.messages[0])
    assert.match(message, /已删除 2 条，另有 1 条未删除/)
    assert.match(message, /识别影像 3.*仍用于分类对比，暂时不能删除/)
    assert.match(message, /对比 #103/)
    assert.doesNotMatch(textOf(root), /已删除|跳过|对比 #103/)
    assert.doesNotMatch(textOf(root), /识别影像 [12]\b/)
    assert.match(textOf(root), /识别影像 4/)
    assert.match(textOf(root), /识别影像 5/)
    assert.ok(nodes(root).some(node => node.tag === 'h2' && textOf(node).trim() === '识别影像 3'))
    assert.equal(router.currentRoute.value.query.resultId, 'result-3')
    assert.deepEqual(detailRequests, ['result-3', 'result-3'])
  } finally { close() }
})

test('删除预览能区分名称和模型相同的可删记录与受阻记录', async () => {
  const first = '32cf218f-c4be-44b8-8fcf-58d41b8d887e'
  const second = '32cf218f-c4be-44b8-8fcf-58d41b8d2a43'
  const same = identificationRow(1)
  const rows = [
    { ...same, result_id: first, completed_at: '2026-12-31T02:15:00Z' },
    { ...same, result_id: second, completed_at: '2026-12-31T03:25:00Z' },
  ]
  let confirmations = 0
  api.identificationList = async ({ page, page_size }) => ({ items: rows, total: rows.length, page, page_size })
  api.identificationDeletePreview = async () => ({
    confirmation_token: 'one-available', deletable_ids: [first], excluded: [referenced(second, 102)], impacts: [],
  })
  api.identificationDeleteConfirm = async () => { confirmations += 1 }
  const { root, close } = await mountIdentification()
  try {
    const [firstTime, secondTime] = nodes(root).filter(node => node.tag === 'time').map(node => textOf(node).trim())
    assert.notEqual(firstTime, secondTime)
    await check(root, '全选本页')
    await clickButton(root, '查看可删除的记录')
    const dialog = nodes(root).find(node => node.tag === 'dialog')
    const deletable = nodes(dialog).find(node => node.tag === 'section' && textOf(node).includes('识别影像 1'))
    assert.match(textOf(deletable), /记录号.*1b8d887e/)
    assert.ok(textOf(deletable).includes(firstTime))
    const blocked = nodes(dialog).find(node => node.tag === 'li' && textOf(node).includes('仍用于分类对比'))
    assert.match(textOf(blocked), /记录号.*1b8d2a43/)
    assert.ok(textOf(blocked).includes(secondTime))
    assert.doesNotMatch(textOf(dialog), /32cf218f-c4be/)
    await clickButton(root, '取消')
    assert.equal(confirmations, 0)
  } finally { close() }
})

for (const discoveredAt of ['首次预览', '确认时范围变化']) {
  test(`${discoveredAt}发现记录已不可用，关闭预览后只刷新历史`, async () => {
    const first = identificationRow(1)
    const second = identificationRow(2)
    let rows = [first, second]
    const listReads = []
    const detailReads = []
    const confirmations = []
    const revised = {
      confirmation_token: 'only-second', deletable_ids: ['result-2'], impacts: [],
      excluded: [{ result_id: 'result-1', reason: 'NOT_AVAILABLE', references: [] }],
    }
    api.identificationList = async ({ page, page_size }) => {
      listReads.push(page)
      return { items: rows, total: rows.length, page, page_size }
    }
    api.identificationDetail = async id => {
      detailReads.push(id)
      return identificationDetail(first)
    }
    api.identificationDeletePreview = async () => {
      if (discoveredAt === '首次预览') {
        rows = [second]
        return revised
      }
      return { confirmation_token: 'both-records', deletable_ids: ['result-1', 'result-2'], excluded: [], impacts: [] }
    }
    api.identificationDeleteConfirm = async body => {
      confirmations.push(body.confirmation_token)
      rows = [second]
      throw { isAxiosError: true, response: { status: 409, data: { code: 409,
        data: { error_code: 'HISTORY_DELETE_PREVIEW_CHANGED', preview: revised },
      } } }
    }
    const { root, close, router } = await mountIdentification('/identification-history?resultId=result-1')
    try {
      await check(root, '全选本页')
      await clickButton(root, '查看可删除的记录')
      if (discoveredAt === '确认时范围变化') await clickButton(root, '确认删除 2 条')
      const dialog = nodes(root).find(node => node.tag === 'dialog')
      assert.match(textOf(dialog), /识别影像 1.*记录已不存在或无法访问/)
      assert.deepEqual(listReads, [1])
      await clickButton(root, '取消')
      assert.deepEqual(confirmations, discoveredAt === '首次预览' ? [] : ['both-records'])
      assert.deepEqual(listReads, [1, 1])
      assert.deepEqual(detailReads, ['result-1'])
      assert.equal(router.currentRoute.value.query.resultId, undefined)
      assert.doesNotMatch(textOf(root), /识别影像 1/)
      assert.match(textOf(root), /识别影像 2/)
      assert.deepEqual(api.messages, [])
    } finally { close() }
  })
}

test('单选的识别结果被引用时预览解释原因且不提供确认删除', async () => {
  const rows = [identificationRow(1), identificationRow(2)]
  api.identificationList = async ({ page, page_size }) => ({ items: rows, total: 2, page, page_size })
  api.identificationDeletePreview = async body => {
    assert.deepEqual(body, { result_ids: ['result-2'] })
    return { confirmation_token: null, deletable_ids: [], excluded: [referenced('result-2', 102)], impacts: [] }
  }
  const { root, close } = await mountIdentification()
  try {
    await check(root, '选择 识别影像 2')
    await clickButton(root, '查看可删除的记录')
    const dialog = nodes(root).find(node => node.tag === 'dialog')
    const preview = textOf(dialog)
    assert.match(preview, /已选 1 条/)
    assert.match(preview, /可删除 0 条/)
    assert.match(preview, /其中 1 条仍用于分类对比/)
    assert.match(preview, /识别影像 2.*仍用于分类对比，暂时不能删除/)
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
    return identificationDetail(lastRow)
  }
  api.identificationDeletePreview = async body => {
    assert.deepEqual(body, { result_ids: ['result-21'] })
    return { confirmation_token: 'last-row-token', deletable_ids: ['result-21'], excluded: [], impacts: [] }
  }
  api.identificationDeleteConfirm = async () => {
    deleted = true
    return { deleted_ids: ['result-21'], skipped: [] }
  }
  const { root, close, router } = await mountIdentification('/identification-history?page=2&resultId=result-21')
  try {
    await check(root, '选择 识别影像 21')
    await clickButton(root, '查看可删除的记录')
    await clickButton(root, '确认删除 1 条')
    assert.match(messageText(api.messages[0]), /已删除 1 条/)
    assert.match(textOf(root), /识别影像 20/)
    assert.doesNotMatch(textOf(root), /识别影像 21/)
    assert.deepEqual(router.currentRoute.value.query, { page: '1' })
    assert.deepEqual(listPages, [2, 2, 1])
    assert.deepEqual(detailRequests, ['result-21'])
  } finally { close() }
})

test('识别历史可直达第二页详情、刷新并返回同一页，再翻回第一页', async () => {
  const rows = Array.from({ length: 21 }, (_, index) => identificationRow(index + 1))
  const listRequests = []
  const detailRequests = []
  api.identificationList = async ({ page, page_size }) => {
    listRequests.push(page)
    const items = rows.slice((page - 1) * page_size, page * page_size)
    return { items, total: rows.length, page, page_size }
  }
  api.identificationDetail = async id => {
    detailRequests.push(id)
    return identificationDetail(rows.find(row => row.result_id === id))
  }
  const url = '/identification-history?page=2&resultId=result-21'
  const { root, close, router } = await mountIdentification(url)
  try {
    const hasDetail = () => nodes(root).some(node =>
      node.tag === 'h2' && textOf(node).trim() === '识别影像 21')
    assert.ok(hasDetail())
    await clickButton(root, '刷新')
    assert.ok(hasDetail())
    assert.deepEqual(detailRequests, ['result-21', 'result-21'])
    assert.deepEqual(listRequests, [2])

    await clickButton(root, '返回列表')
    assert.ok(!hasDetail())
    assert.deepEqual(router.currentRoute.value.query, { page: '2' })
    nodes(root).find(node => node.tag === 'ElPagination').onCurrentChange(1)
    await flush()
    assert.deepEqual(router.currentRoute.value.query, { page: '1' })
    assert.match(textOf(root), /识别影像 20/)
    assert.doesNotMatch(textOf(root), /识别影像 21/)
    assert.deepEqual(listRequests, [2, 1])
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
    await clickButton(root, '查看可删除的记录')
    await clickButton(root, '取消')
    previews[0].resolve({ confirmation_token: 'cancelled', deletable_ids: ['result-1', 'result-2'], excluded: [], impacts: [] })
    await flush()
    assert.ok(!nodes(root).some(node => node.tag === 'dialog'))

    await check(root, '选择 识别影像 2', false)
    await clickButton(root, '查看可删除的记录')
    nodes(root).find(node => node.tag === 'ElPagination').onCurrentChange(2)
    await flush()
    assert.ok(!nodes(root).some(node => node['aria-label'] === '全选本页'))
    assert.equal(nodes(root).find(node => node['aria-label'] === '选择 识别影像 1').disabled, true)
    previews[1].resolve({ confirmation_token: 'old-page', deletable_ids: ['result-1'], excluded: [], impacts: [] })
    nextPage.resolve({ items: [identificationRow(21)], total: 21, page: 2, page_size: 20 })
    await flush()
    assert.ok(!nodes(root).some(node => node.tag === 'dialog'))
    const previewButton = nodes(root).find(node => node.tag === 'ElButton' && textOf(node).trim() === '查看可删除的记录')
    assert.equal(previewButton.disabled, true)
    await check(root, '全选本页')
    await clickButton(root, '查看可删除的记录')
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
    await clickButton(context.root, '查看可删除的记录')
    await context.selectMode('binary')
    pending.resolve({ confirmation_token: 'old-mode', deletable_ids: [178], excluded: [], impacts: [] })
    await flush()
    assert.match(textOf(context.root), /LCD-Net/)
    assert.ok(!nodes(context.root).some(node => node.tag === 'dialog'))
    const binaryCheckbox = nodes(context.root).find(node => node['aria-label'] === '选择 前期影像 → 后期影像')
    assert.equal(binaryCheckbox.checked, false)
    await context.selectMode('classification')
    const previewButton = nodes(context.root).find(node => node.tag === 'ElButton' && textOf(node).trim() === '查看可删除的记录')
    assert.equal(previewButton.disabled, true)
  } finally { context.close() }
})

for (const [reason, label, explanation] of [
  ['CANCELLED_TASK', '已取消', /可删除 0 条.*我的任务.*移除关联的已取消记录/s],
  ['STOPPED_TASK', '正在停止或已停止', /可删除 0 条.*等关联任务停止.*我的任务.*移除记录/s],
]) {
  test(`二值成果被${label}的任务保留时，预览给出解除关联的操作`, async () => {
    const context = await mount({ url: '/change-history?mode=binary' })
    const resultId = `binary:${binaryTaskId}`
    api.deletePreview = async body => {
      assert.deepEqual(body, { result_ids: [resultId] })
      return { deletable_ids: [], excluded: [{ result_id: resultId, reason, references: [] }], confirmation_token: null, impacts: [] }
    }
    try {
      await check(context.root, '选择 前期影像 → 后期影像')
      await clickButton(context.root, '查看可删除的记录')
      const preview = textOf(nodes(context.root).find(node => node.tag === 'dialog'))
      assert.match(preview, explanation)
      assert.doesNotMatch(preview, /仍用于分类对比|确认删除/)
    } finally { context.close() }
  })
}

test('按二值模式筛选后单独删除二值结果，分类对比仍可查看', async () => {
  const context = await mount({ url: '/change-history?mode=binary' })
  const binaryHistoryId = `binary:${binaryTaskId}`
  const requests = []
  const list = api.list
  api.deletePreview = async body => {
    requests.push(body)
    return { deletable_ids: [binaryHistoryId], excluded: [], confirmation_token: 'preview-binary', impacts: [] }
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
    await clickButton(context.root, '查看可删除的记录')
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

test('确认响应丢失后先只读核对，核对断网可重试，原记录不可用时刷新列表', async () => {
  const row = identificationRow(1)
  let rows = [row]
  const previews = []
  const confirmations = []
  api.identificationList = async ({ page, page_size }) => ({ items: rows, total: rows.length, page, page_size })
  api.identificationDetail = async () => identificationDetail(row)
  api.identificationDeletePreview = async body => {
    previews.push(body.result_ids)
    if (previews.length === 1) return { confirmation_token: 'original', deletable_ids: ['result-1'], excluded: [], impacts: [] }
    if (previews.length === 2) throw { isAxiosError: true, code: 'ERR_NETWORK' }
    return {
      confirmation_token: null, deletable_ids: [], impacts: [],
      excluded: [ { result_id: 'result-1', reason: 'NOT_AVAILABLE', references: [] } ],
    }
  }
  api.identificationDeleteConfirm = async body => {
    confirmations.push(body.confirmation_token)
    rows = []
    throw { isAxiosError: true, code: 'ECONNABORTED' }
  }
  const { root, close, router } = await mountIdentification('/identification-history?resultId=result-1')
  const dialog = () => nodes(root).find(node => node.tag === 'dialog')
  try {
    await check(root, '选择 识别影像 1')
    await clickButton(root, '查看可删除的记录')
    await clickButton(root, '确认删除 1 条')
    assert.deepEqual(previews, [['result-1'], ['result-1']])
    assert.deepEqual(confirmations, ['original'])
    assert.match(textOf(dialog()), /暂时无法核对删除结果/)
    assert.doesNotMatch(textOf(dialog()), /确认删除 1 条/)
    await clickButton(root, '核对删除结果')
    assert.deepEqual(previews, [['result-1'], ['result-1'], ['result-1']])
    assert.deepEqual(confirmations, ['original'])
    assert.match(messageText(api.messages[0]), /1 条记录已不可用/)
    assert.doesNotMatch(messageText(api.messages[0]), /已删除 1 条/)
    assert.equal(router.currentRoute.value.query.resultId, undefined)
    assert.doesNotMatch(textOf(root), /识别影像 1/)
  } finally { close() }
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
  api.identificationDetail = async () => identificationDetail(row)
  let checks = 0
  api.identificationDeletePreview = async () => ({
    confirmation_token: ++checks === 1 ? 'checked-one' : 'checked-again', deletable_ids: ['result-1'], excluded: [], impacts: [],
  })
  api.identificationDeleteConfirm = body => {
    requests.push(body)
    return pending.promise
  }
  const { root, close, router } = await mountIdentification('/identification-history?resultId=result-1')
  try {
    await check(root, '选择 识别影像 1')
    await clickButton(root, '查看可删除的记录')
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
    assert.match(textOf(nodes(root).find(node => node.role === 'alert')), /1 条记录目前仍可删除.*核对后再确认/)
    assert.equal(checks, 2)
    assert.deepEqual(api.messages, [])
    assert.doesNotMatch(textOf(root), /已删除 \d+ 条|跳过/)
    assert.ok(nodes(root).some(node => node.tag === 'h2' && textOf(node).trim() === '识别影像 1'))
    assert.equal(router.currentRoute.value.query.resultId, 'result-1')
    assert.deepEqual(listRequests, [1])
  } finally { close() }
})

test('无效二值标识和非十进制分类标识均不打开详情，历史列表仍可用', async () => {
  const invalidIds = [
    'binary:..', 'binary:other/178', 'binary:ABCDEF0123456789ABCDEF0123456789', '1e2', '0x10',
  ]
  for (const id of invalidIds) {
    const context = await mount({ url: `/change-history?resultId=${encodeURIComponent(id)}` })
    try {
      assert.match(textOf(context.root), /前期影像/)
      assert.ok(!nodes(context.root).some(node => node['aria-label'] === '二值变化检测结果'))
      assert.deepEqual(context.detailRequests, [], id)
      assert.deepEqual(context.binaryRequests, [], id)
    } finally { context.close() }
  }
})

test('零变化二值历史的源栅格丢失时仍可下载两种已生成矢量', async () => {
  const requests = []
  api.vectorQuery = query => {
    requests.push(query)
    return {
      ...query, id: query.format === 'gpkg' ? 81 : 82, status: 'ready',
      expires_at: new Date(Date.now() + 3600000).toISOString(), size_bytes: 250, reason: null,
    }
  }
  api.vectorDownload = id => ({ url: `/api/exports/${id}/download/file/test_${id}` })
  const context = await mount({
    url: '/change-history?mode=binary',
    binaryStatistics: { changed_area_m2: 0, valid_area_m2: 1_000_000, change_ratio: 0 },
    binaryChangedPixels: 0,
    binaryRaster: { raster_status: 'missing', raster_message: '二值检测结果文件已确认丢失' },
  })
  const downloads = []
  globalThis.document = { createElement: () => ({ click() { downloads.push(this.href) } }) }
  try {
    await context.openRow('前期影像')
    assert.match(textOf(context.root), /二值检测结果文件已确认丢失/)
    await clickButton(context.root, '下载矢量')
    const format = nodes(context.root).find(node => node['aria-label'] === '矢量格式')
    format.onChange({ target: { value: 'shp' } })
    await flush()
    assert.deepEqual(downloads, ['/api/exports/81/download/file/test_81'])
    await clickButton(context.root, '下载矢量')
    assert.deepEqual(requests, [
      { source: 'binary_change', result_id: binaryTaskId, format: 'gpkg' },
      { source: 'binary_change', result_id: binaryTaskId, format: 'shp' },
    ])
    assert.deepEqual(downloads, ['/api/exports/81/download/file/test_81', '/api/exports/82/download/file/test_82'])
  } finally {
    delete globalThis.document
    context.close()
  }
})

test('打开已确认丢失的二值历史时，保留原记录、任务资料和统计，可按权限删除后另交', async () => {
  const context = await mount({
    url: `/change-history?mode=binary&resultId=binary:${binaryTaskId}`,
    binaryRaster: {
      raster_status: 'missing', raster_message: '二值检测结果文件已确认丢失',
      raster_url: null, preview_url: null, report_url: null,
    },
  })
  try {
    const alert = nodes(context.root).find(node => node.role === 'alert')
    assert.match(textOf(alert), /二值检测结果文件已确认丢失/)
    assert.match(textOf(alert), /变化图、GeoTIFF 下载和生成 PDF 报告.*不可用/)
    const visible = textOf(context.root)
    assert.match(visible, /1 条.*已完成/)
    assert.match(visible, new RegExp(`任务编号\\s+${binaryTaskId}`))
    assert.match(visible, /前期影像\s+前期影像.*2026-07-02.*后期影像\s+后期影像.*2026-07-15.*旧版本 v1\.0.*判定阈值\s+0.5/)
    assert.match(visible, /变化面积\s+8 公顷.*两期共同有效面积\s+100 公顷.*变化占比\s+8%/)
    assert.match(visible, /保留这条历史可继续查看原统计.*删除后可按相同条件重新检测/)
    assert.doesNotMatch(visible, /正在读取检测结果|正在加载二值变化图|重新分析/)
    assert.deepEqual(context.binaryRequests, [binaryResultPath])
    assert.deepEqual(api.binarySubmissions, [])
  } finally { context.close() }
})

test('待核对的二值历史保持未知统计，返回列表和重新检查均不自动提交', async () => {
  const context = await mount({
    url: `/change-history?page=1&mode=binary&resultId=binary:${binaryTaskId}`,
    binaryChangedPixels: null,
    binaryStatistics: { changed_area_m2: null, valid_area_m2: null, change_ratio: null },
    binaryRaster: {
      raster_status: 'pending_verification', raster_message: '二值检测结果文件待核对，请重新检查',
      raster_url: null, preview_url: null, report_url: null, artifact: null,
    },
  })
  try {
    const alert = nodes(context.root).find(node => node.role === 'alert')
    assert.match(textOf(alert), /二值检测结果文件待核对/)
    const visible = textOf(context.root)
    assert.match(visible, /变化面积\s+未知.*两期共同有效面积\s+未知.*变化占比\s+未知/)
    assert.doesNotMatch(visible, /正在读取检测结果|正在加载二值变化图|未发现变化|删除后可按相同条件重新检测|使用原版本修复/)
    assert.deepEqual(context.binaryRequests, [binaryResultPath])
    assert.deepEqual(api.binarySubmissions, [])

    await clickButton(context.root, '返回列表')
    assert.deepEqual(context.router.currentRoute.value.query, { page: '1', mode: 'binary' })
    assert.doesNotMatch(textOf(context.root), /二值检测结果文件待核对/)
    await context.openRow('前期影像')
    await clickButton(context.root, '重新检查')
    assert.equal(context.router.currentRoute.value.query.resultId, `binary:${binaryTaskId}`)
    assert.deepEqual(context.binaryRequests, [binaryResultPath, binaryResultPath, binaryCheckPath])
    assert.deepEqual(api.binarySubmissions, [])
  } finally { context.close() }
})

test('重新检查二值详情时若断网，仍可看已读资料并在同一结果重试', async () => {
  const url = `/change-history?page=2&mode=binary&resultId=binary:${binaryTaskId}`
  const context = await mount({ url })
  const read = api.binary
  const failedRequests = []
  api.binary = (path, options) => {
    if (failedRequests.length > 0) return read(path, options)
    failedRequests.push(path)
    return Promise.reject({ isAxiosError: true, code: 'ERR_NETWORK' })
  }
  try {
    assert.match(textOf(context.root), /旧版本 v1.0/)
    await clickButton(context.root, '重新检查')
    const alert = nodes(context.root).find(node => node.role === 'alert')
    assert.match(textOf(alert), /网络已断开.*网络恢复后，请点“重新检查”/)
    assert.match(textOf(context.root), /旧版本 v1.0.*变化面积\s+8 公顷/)
    assert.doesNotMatch(textOf(context.root), /缺失|损坏|正在读取检测结果|正在加载二值变化图/)
    assert.deepEqual(failedRequests, [binaryCheckPath])

    await clickButton(context.root, '重新检查')
    assert.match(textOf(context.root), /旧版本 v1.0/)
    assert.doesNotMatch(textOf(context.root), /网络连接失败|重新分析/)
    assert.equal(context.router.currentRoute.value.fullPath, url)
    assert.deepEqual(context.listRequests, [{ page: 2, mode: 'binary' }])
    assert.deepEqual(context.binaryRequests, [
      binaryResultPath, binaryResultPath + '/preview',
      binaryCheckPath, binaryResultPath + '/preview',
    ])
    assert.deepEqual(api.binarySubmissions, [])
  } finally { context.close() }
})

test('代理 5xx 返回的非公开错误不出现在二值结果详情', async () => {
  const context = await mount({
    url: `/change-history?resultId=binary:${binaryTaskId}`,
    binaryResultError: {
      isAxiosError: true,
      response: { status: 502, data: { message: 'upstream connection refused' } },
    },
  })
  try {
    const alert = nodes(context.root).find(node => node.role === 'alert')
    assert.match(textOf(alert), /暂时无法读取这次检测的结果.*重新检查/)
    assert.doesNotMatch(textOf(context.root), /upstream|正在读取检测结果|正在加载二值变化图/)
    assert.deepEqual(context.binaryRequests, [binaryResultPath])
  } finally { context.close() }
})

test('二值结果读出后发现变化图损坏，仍可读取原 PDF 并继续检查变化图', async () => {
  const context = await mount({
    url: `/change-history?resultId=binary:${binaryTaskId}`,
    binaryPreviewError: {
      isAxiosError: true,
      response: { status: 409, data: new Blob([JSON.stringify({
        code: 409, message: '二值检测结果文件已损坏', data: {
          error_code: 'ARTIFACT_UNAVAILABLE', status: 'SUCCEEDED', raster_status: 'corrupt',
          missing_items: [{ resource: 'raster' }], actions: ['check_result'],
        },
      })]) },
    },
  })
  try {
    const alert = nodes(context.root).find(node => node.role === 'alert')
    assert.match(textOf(alert), /二值检测结果文件已损坏/)
    const visible = textOf(context.root)
    assert.match(visible, /旧版本 v1.0.*变化面积\s+8 公顷/)
    assert.match(visible, /已生成且仍有效的 PDF 报告可预览和下载，矢量成品也可下载/)
    assert.match(visible, /保留这条历史可继续查看原统计.*删除后可按相同条件重新检测/)
    assert.doesNotMatch(visible, /正在读取检测结果|正在加载二值变化图|重新分析|开始检测/)
    const rasterButton = nodes(context.root).find(node => node.tag === 'ElButton' && textOf(node).trim() === '下载 GeoTIFF')
    assert.equal(rasterButton.disabled, true)
    context.pdfFiles.set('ha', readyPdf({ source: 'binary_change', result_id: binaryTaskId, unit: 'ha' }))
    const frame = await context.openReport()
    assert.equal(await resolveObjectURL(frame.src).text(), 'saved-binary-report')
    assert.deepEqual(context.reportSubmissions, [])
    await clickButton(context.root, '关闭')
    assert.deepEqual(context.binaryRequests, [binaryResultPath, binaryResultPath + '/preview'])
    const read = api.binary
    api.binary = (path, options) => (path === binaryResultPath + '/preview'
      ? Promise.resolve(new Blob(['restored-preview'], { type: 'image/png' })) : read(path, options))
    await clickButton(context.root, '重新检查')
    assert.equal(context.router.currentRoute.value.query.resultId, `binary:${binaryTaskId}`)
    const image = nodes(context.root).find(node => node.tag === 'img' && node.alt.startsWith('二值变化图'))
    assert.equal(await resolveObjectURL(image.src).text(), 'restored-preview')
    assert.deepEqual(api.binarySubmissions, [])
  } finally { context.close() }
})

test('重新检查后只显示最新预览，迟到的旧预览不会覆盖', async () => {
  const context = await mount()
  const read = api.binary
  const oldPreview = Promise.withResolvers()
  let attempts = 0
  api.binary = async (path, options) => {
    if (path !== binaryResultPath + '/preview') return read(path, options)
    attempts += 1
    return attempts === 1 ? oldPreview.promise : new Blob(['latest-preview'], { type: 'image/png' })
  }
  try {
    await context.openRow('前期影像')
    assert.match(textOf(context.root), /正在加载二值变化图/)
    await clickButton(context.root, '重新检查')
    oldPreview.resolve(new Blob(['old-preview'], { type: 'image/png' }))
    await flush()
    const image = nodes(context.root).find(node => node.tag === 'img' && node.alt.startsWith('二值变化图'))
    assert.equal(await resolveObjectURL(image.src).text(), 'latest-preview')
    assert.deepEqual(api.binarySubmissions, [])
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
    assert.match(textOf(context.root), /检测已完成，影像坐标信息无法用于计算变化面积。请核对原影像的坐标系和分辨率。/)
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

test('二值变化图暂时打不开时，重试只读取预览图，保留已显示的结果', async () => {
  const context = await mount()
  const read = api.binary
  let failures = 0
  api.binary = async (path, options) => {
    if (path === binaryResultPath + '/preview' && failures === 0) {
      failures += 1
      throw { isAxiosError: true, code: 'ETIMEDOUT' }
    }
    return read(path, options)
  }
  try {
    await context.openRow('前期影像')
    assert.match(textOf(context.root), /旧版本 v1\.0/)
    const alert = nodes(context.root).find(node => node.role === 'alert')
    assert.match(textOf(alert), /变化图加载超时.*仍可查看.*重试变化图/)
    await clickButton(context.root, '重试变化图')
    const image = nodes(context.root).find(node => node.tag === 'img' && node.alt.startsWith('二值变化图'))
    assert.equal(await resolveObjectURL(image.src).text(), 'preview')
    assert.deepEqual(context.binaryRequests, [binaryResultPath, binaryResultPath + '/preview'])
    assert.doesNotMatch(textOf(context.root), /变化图暂时打不开|重新分析/)
  } finally { context.close() }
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
    assert.match(text, /原模型不可用，不能用它重新检测/)
    assert.match(text, /历史模型/)
    assert.match(text, /导出 PDF/)
    assert.match(text, /可查看/)
    assert.ok(nodes(context.root).some(node => node.tag === 'table'))
    const frame = await context.openReport()
    assert.equal(await resolveObjectURL(frame.src).text(), 'classification-report-ha')
    assert.deepEqual(context.reportSubmissions, [{ source: 'classification_change', result_id: '178', unit: 'ha' }])
    assert.deepEqual(context.binaryRequests, [])
  } finally { context.close() }
})

test('制图待接续的分类历史展示原计算时间和矩阵，暂停新报告与新矢量导出', async () => {
  const history = await mount({ url: '/change-history?mode=classification&resultId=178', mappingStatus: 'RECOVERY_PENDING' })
  try {
    const matrix = () => nodes(history.root).find(node => node.tag === 'table')
    assert.ok(matrix())
    assert.match(textOf(history.root), /计算于.*2026/)
    assert.match(textOf(history.root), /制图待核对或接续/)
    api.pdfLookup = async () => { throw { isAxiosError: true, response: { status: 409,
      data: { code: 409, message: '制图完成后可生成 PDF 报告。' } } } }
    await clickButton(history.root, '导出 PDF')
    assert.match(textOf(history.root), /制图完成后可生成 PDF 报告。/)
    assert.ok(!nodes(history.root).some(node => node.tag === 'ElButton' && textOf(node).trim() === '预览 PDF'))
    const vector = nodes(history.root).find(node => node.tag === 'button' && textOf(node).trim() === '导出矢量')
    assert.equal(vector?.disabled, true)
    await selectAreaUnit(history.root, 'm2')
    assert.match(textOf(matrix()), /123/)
    assert.match(textOf(matrix()), /平方米/)
    assert.deepEqual(history.reportSubmissions, [])
  } finally { history.close() }
})

test('部分完成历史缺转移栅格时暂停新矢量，仍可下载已生成的另一格式', async () => {
  api.vectorQuery = query => query.format === 'gpkg' ? null : {
    ...query, id: 83, status: 'ready', size_bytes: 320,
    expires_at: new Date(Date.now() + 3600000).toISOString(), reason: null,
  }
  api.vectorDownload = id => ({ url: `/api/exports/${id}/download/file/cached` })
  const history = await mount({ url: '/change-history?mode=classification&resultId=178', mappingStatus: 'FAILED' })
  const downloads = []
  const originalDocument = globalThis.document
  globalThis.document = { createElement: () => ({ click() { downloads.push(this.href) } }) }
  try {
    const generate = nodes(history.root).find(node => node.tag === 'button' && textOf(node).trim() === '导出矢量')
    assert.equal(generate?.disabled, true)
    assert.match(textOf(history.root), /补齐转移栅格后可生成新的矢量文件/)
    const format = nodes(history.root).find(node => node['aria-label'] === '矢量格式')
    format.onChange({ target: { value: 'shp' } })
    await flush()
    await clickButton(history.root, '下载矢量')
    assert.deepEqual(downloads, ['/api/exports/83/download/file/cached'])
  } finally {
    globalThis.document = originalDocument
    history.close()
  }
})

test('部分完成历史登记转移栅格时可提交矢量导出', async () => {
  const history = await mount({
    url: '/change-history?mode=classification&resultId=178', mappingStatus: 'STOPPED',
    transitionRaster: { filename: 'transition.tif', media_type: 'image/tiff' },
  })
  try {
    const generate = nodes(history.root).find(node => node.tag === 'button' && textOf(node).trim() === '导出矢量')
    assert.ok(generate)
    assert.equal(generate.disabled, false)
  } finally { history.close() }
})

test('分类历史区分已核实原本无图和转移图来源不明', async () => {
  for (const [mappingStatus, notice] of [
    ['LEGACY_NO_MAP', /旧记录原本没有转移图/],
    ['UNVERIFIED', /暂时无法确认转移图来源，核实后可生成 PDF 报告/],
  ]) {
    const history = await mount({ url: '/change-history?mode=classification&resultId=178', mappingStatus })
    try {
      assert.ok(nodes(history.root).some(node => node.tag === 'table'))
      assert.match(textOf(history.root), notice)
      assert.ok(nodes(history.root).find(node => node.tag === 'ElButton' && textOf(node).trim() === '导出 PDF'))
    } finally { history.close() }
  }
})

test('分类历史刷新断网时保留矩阵，重新查询后更新制图阶段', async () => {
  const history = await mount({ url: '/change-history?mode=classification&resultId=178', mappingStatus: 'RUNNING' })
  const originalDetail = api.detail
  try {
    api.detail = async () => { throw { isAxiosError: true, code: 'ERR_NETWORK' } }
    await clickButton(history.root, '刷新')
    assert.ok(nodes(history.root).some(node => node.tag === 'table'))
    assert.match(textOf(history.root), /网络连接失败/)
    api.detail = async id => ({
      ...await originalDetail(id), status: 'FAILED', mapping_status: 'FAILED',
    })
    await clickButton(history.root, '刷新')
    assert.ok(nodes(history.root).some(node => node.tag === 'table'))
    assert.match(textOf(history.root), /制图失败，待补图/)
    assert.match(textOf(history.root), /部分完成/)
    assert.doesNotMatch(textOf(history.root), /网络连接失败/)
  } finally { history.close() }
})

test('分类历史补图确认超时时重用请求编号，随后自动跟进制图和报告', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const history = await mount({ url: '/change-history?mode=classification&resultId=178', mappingStatus: 'FAILED' })
  const previous = api.detail
  const attempt = '7d042cd5-0913-414e-901f-c16beb00fc85'
  let currentAttempt = attempt
  let status = 'FAILED'
  const calls = []
  api.detail = async id => ({
    ...await previous(id),
    status: status === 'RUNNING' ? 'PROCESSING' : status,
    mapping_status: status,
    mapping_stage: status === 'RUNNING' ? 'QUEUED' : null,
    mapping_attempt_id: currentAttempt,
    mapping_can_stop: status === 'RUNNING',
    mapping_can_regenerate: status === 'FAILED',
  })
  api.regenerate = async payload => {
    calls.push(payload)
    if (calls.length === 1) throw { isAxiosError: true, code: 'ECONNABORTED' }
    currentAttempt = payload.request_id
    status = 'RUNNING'
    return {
      ...await api.detail(178), request_id: attempt,
      inputs: { before_image_id: 1, after_image_id: 2, model_id: 145 },
      periods: { before: {}, after: {} },
    }
  }
  try {
    await clickButton(history.root, '刷新')
    await clickButton(history.root, '重新生成转移图')
    assert.match(textOf(history.root), /暂时无法确认制图操作结果/)
    await clickButton(history.root, '重新生成转移图')
    assert.deepEqual(calls, [
      { request_id: calls[0].request_id, expected_mapping_attempt_id: attempt },
      { request_id: calls[0].request_id, expected_mapping_attempt_id: attempt },
    ])
    assert.match(textOf(history.root), /制图排队中/)
    assert.ok(nodes(history.root).some(node => node.tag === 'table'))
    status = 'SUCCEEDED'
    t.mock.timers.tick(1500)
    await flush()
    assert.match(textOf(history.root), /制图已完成/)
    assert.ok(nodes(history.root).find(node => node.tag === 'ElButton' && textOf(node).trim() === '导出 PDF'))
  } finally { history.close() }
})

test('分类对比历史的报告单位只查询，明确导出后可下载，并能切回原单位复用', async () => {
  const history = await mount({ url: '/change-history?resultId=178' })
  const downloads = []
  const originalDocument = globalThis.document
  globalThis.document = { createElement: () => ({
    click() { downloads.push(this.href) },
  }) }
  try {
    const initialPreview = await history.openReport()
    assert.equal(await resolveObjectURL(initialPreview.src).text(), 'classification-report-ha')
    const select = nodes(history.root).find(node => node['aria-label'] === '报告单位')
    select['onUpdate:modelValue']('m2')
    await flush()
    assert.equal(resolveObjectURL(initialPreview.src), undefined)
    assert.deepEqual(history.reportSubmissions.map(query => query.unit), ['ha'])
    const submit = nodes(history.root).filter(node => node.tag === 'ElButton' && textOf(node).trim() === '导出 PDF').at(-1)
    await submit.onClick()
    await flush()
    await clickButton(history.root, '预览 PDF')
    const preview = nodes(history.root).find(node => node.tag === 'iframe')
    assert.equal(await resolveObjectURL(preview.src).text(), 'classification-report-m2')
    await clickButton(history.root, '下载 PDF')
    assert.deepEqual(downloads, ['/api/exports/pdf/42/download/file/saved'])
    select['onUpdate:modelValue']('ha')
    await flush()
    await clickButton(history.root, '预览 PDF')
    const reopened = nodes(history.root).find(node => node.tag === 'iframe')
    assert.equal(await resolveObjectURL(reopened.src).text(), 'classification-report-ha')
    assert.deepEqual(history.reportQueries.map(query => query.unit), ['ha', 'm2', 'ha'])
    assert.deepEqual(history.reportSubmissions.map(query => query.unit), ['ha', 'm2'])
  } finally {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
    history.close()
  }
})

test('模型仍有关联时不误报不可用', async () => {
  const context = await mount({ url: '/change-history?resultId=178' })
  try {
    assert.doesNotMatch(textOf(context.root), /原模型不可用/)
  } finally { context.close() }
})

test('关闭正在排队的分类报告会停止页面查询，重开后按原编号复用并忽略旧回包', async t => {
  const context = await mount({ url: '/change-history?resultId=178' })
  const lateStatus = Promise.withResolvers()
  const reads = []
  const submissions = []
  const query = { source: 'classification_change', result_id: '178', unit: 'ha' }
  const pending = {
    ...readyPdf(query), status: 'queued', phase: 'QUEUED', progress: 0,
    expires_at: null, generated_at: null, size_bytes: null,
  }
  api.pdfSubmit = body => {
    submissions.push(body)
    return Promise.resolve({ ...pending, created: true })
  }
  api.pdfLookup = (query, signal) => {
    reads.push({ query, signal })
    if (reads.length === 1) return Promise.resolve(null)
    if (reads.length === 2) return lateStatus.promise
    context.pdfFiles.set('ha', readyPdf(query))
    return Promise.resolve(context.pdfFiles.get('ha'))
  }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    await clickButton(context.root, '导出 PDF')
    assert.deepEqual(submissions, [query])
    assert.match(textOf(context.root), /等待空闲的导出资源.*可以离开/)
    t.mock.timers.tick(1000)
    await flush()
    assert.equal(reads.length, 2)
    await clickButton(context.root, '关闭')
    assert.equal(reads[1].signal.aborted, true)
    const frame = await context.openReport()
    assert.equal(await resolveObjectURL(frame.src).text(), 'classification-report-ha')
    lateStatus.resolve(pending)
    await flush()
    assert.match(textOf(context.root), /PDF 已导出/)
    assert.doesNotMatch(textOf(context.root), /等待空闲的导出资源/)
    assert.deepEqual(submissions, [query])
    t.mock.timers.tick(1000)
    await flush()
    assert.equal(reads.length, 3)
  } finally {
    lateStatus.resolve(null)
    context.close()
  }
})

test('分类对比历史显示后台生成失败原因，重试时复用成品则立即下载', async () => {
  const message = '缺少原始结果栅格，无法导出矢量'
  const writes = []
  api.vectorQuery = query => ({ ...query, id: 61, status: 'failed', expires_at: null, size_bytes: null, reason: message })
  api.vectorSubmit = query => {
    writes.push(query)
    return {
      ...query, id: 62, status: 'ready', created: false,
      expires_at: new Date(Date.now() + 3600000).toISOString(), size_bytes: 3000, reason: null,
    }
  }
  api.vectorDownload = id => ({ url: `/api/exports/${id}/download/file/ready` })
  const context = await mount({ url: '/change-history?resultId=178', modelAvailable: false })
  const downloads = []
  globalThis.document = { createElement: () => ({ click() { downloads.push(this.href) } }) }
  try {
    assert.match(textOf(context.root), new RegExp(message))
    assert.deepEqual(downloads, [])
    assert.deepEqual(writes, [])
    await clickButton(context.root, '重试导出')
    assert.doesNotMatch(textOf(context.root), new RegExp(message))
    assert.match(textOf(context.root), /2\.9 KB/)
    assert.doesNotMatch(textOf(context.root), /保留 24 小时/)
    assert.deepEqual(writes, [{ source: 'classification_change', result_id: '178', format: 'gpkg' }])
    assert.deepEqual(downloads, ['/api/exports/62/download/file/ready'])
  } finally {
    delete globalThis.document
    context.close()
  }
})
