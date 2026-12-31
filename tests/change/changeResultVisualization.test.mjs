import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { setImmediate } from 'node:timers'
import { AxiosError } from 'axios'
import { createRenderer, h, nextTick, shallowRef } from 'vue'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'

const componentPath = '/src/components/change/ChangeResultVisualization.vue'
const matrixPath = '/src/views/change/classification/components/ChangeMatrixPanel.vue'
const matrixSummaryPath = '/src/components/change/ChangeMatrixSummary.vue'
const historyPath = '/src/views/change/history/components/ClassificationChangeHistoryDetail.vue'
const calls = { metadata: [], artifact: [], render: [], downloads: [], scenes: [] }
const layers = []
const fits = []
const map = {
  getView: () => ({ fit: extent => fits.push(extent) }),
  addLayer: layer => layers.push(layer),
  removeLayer: layer => {
    const index = layers.indexOf(layer)
    if (index >= 0) layers.splice(index, 1)
  },
}
let artifactMetadata = null

globalThis.__changeVisualizationTest = {
  calls, map, get artifactMetadata() { return artifactMetadata },
  failRender: null, render: null, artifact: null, savedResultId: null, zipError: null,
}
const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL
let urlSequence = 0
URL.createObjectURL = () => `blob:change-visualization-${++urlSequence}`
URL.revokeObjectURL = () => {}

const server = await createTestServer({
  server: { hmr: false },
  plugins: [{
    name: 'change-visualization-component-test',
    enforce: 'pre',
    resolveId(id) {
      const normalized = id.replaceAll('\\', '/')
      if (id === '@/api/change/classification' || normalized.endsWith('/src/api/change/classification')) return '\0change-test:change-results'
      if (id === '@/api/identification/results' || normalized.endsWith('/src/api/identification/results')) return '\0change-test:identification-results'
      if (id === '@/components/map/BaseOlMap.vue' || normalized.endsWith('/src/components/map/BaseOlMap.vue')) return '\0change-test:base-map'
      if (id === '@/api/image/catalog' || normalized.endsWith('/src/api/image/catalog')) return '\0change-test:image-catalog'
      if (id === '@/utils/result/areaUnits' || normalized.endsWith('/src/utils/result/areaUnits')) return '\0change-test:area-units'
      if (
        id === '@/utils/change/changeResultVisualization'
        || normalized.endsWith('/src/utils/change/changeResultVisualization')
      ) {
        return '\0change-test:visual-utils'
      }
    },
    load(id) {
      if ([componentPath, matrixPath, matrixSummaryPath, historyPath].some(path => id.replaceAll('\\', '/').endsWith(path))) {
        return compileTestComponent(id, 'change-visualization-test')
      }
      if ([
        'ChangeAnalysisProgress.vue', 'ChangeMappingActions.vue', 'ChangeReportPreview.vue', 'ImagePreviewDialog.vue',
        'ResultSourceSummary.vue', 'ResultVectorExport.vue',
      ].some(name => id.endsWith('/' + name))) {
        return `export default { render() { return null } }`
      }
      if (id === '\0change-test:change-results') {
        return `export async function getChangeResultArtifacts(requestId) { globalThis.__changeVisualizationTest.calls.metadata.push(requestId); return globalThis.__changeVisualizationTest.artifactMetadata }
function getArtifact(source, id, filename) { const state = globalThis.__changeVisualizationTest; state.calls.artifact.push({ source, id, filename }); if (state.artifact !== null) return state.artifact(filename); if (filename === 'legend.json') return new Blob([JSON.stringify({ transitions: [{ code: 1, color: '#123456', before: { id: 0, name: '水体' }, after: { id: 1, name: '林地' } }] })], { type: 'application/json' }); return new Blob(['image']) }
function getZip(source, id) {
  const state = globalThis.__changeVisualizationTest
  state.calls.downloads.push({ source, id })
  if (state.zipError !== null) throw state.zipError
  return new Blob(['zip'])
}
export async function getChangeResultArtifact(id, filename) { return getArtifact('current', id, filename) }
export async function getChangeHistoryArtifact(id, filename) { return getArtifact('history', id, filename) }
export async function getChangeResultDownloadZip(id) { return getZip('current', id) }
export async function getChangeHistoryDownloadZip(id) { return getZip('history', id) }`
      }
      if (id === '\0change-test:image-catalog') return `export async function getImageDetails() { throw new Error('此测试不会打开影像预览') }`
      if (id === '\0change-test:identification-results') {
        return `export async function renderIdentificationResult(resultId, params) { const state = globalThis.__changeVisualizationTest; state.calls.render.push({ resultId, params }); if (state.render !== null) return state.render(resultId); if (state.failRender === resultId) throw new Error('分类图不可用'); return new Blob(['class'], { type: 'image/png' }) }`
      }
      if (id === '\0change-test:base-map') {
        return `import { defineComponent, h, onMounted, onBeforeUnmount } from 'vue'; export default defineComponent({ props: { scene: String, viewKey: Number }, emits: ['ready', 'destroyed'], setup(props, { emit }) {
          onMounted(() => { const { calls, map, savedResultId } = globalThis.__changeVisualizationTest; calls.scenes.push(props.scene); emit('ready', map, props.viewKey === savedResultId) });
          onBeforeUnmount(() => emit('destroyed'));
          return () => h('div')
        } })`
      }
      if (id === '\0change-test:area-units') {
        return `export const AREA_UNIT_LABELS = { m2: '平方米', ha: '公顷', km2: '平方公里' }; export function formatAreaFromM2(value, unit) { return unit === 'm2' ? String(value) : unit === 'ha' ? String(value / 10000) : String(value / 1000000) }`
      }
      if (id === '\0change-test:visual-utils') {
        return `export function hasTransitionSnapshot(result) { const transition = result.transition; return transition !== null && transition !== undefined && Array.isArray(transition.transition_pixel_counts) && transition.transition_pixel_counts.length === 36 && Array.isArray(transition.transition_area_m2) && transition.transition_area_m2.length === 36 }
export function legacyTransitionMessage(result) { return hasTransitionSnapshot(result) ? '' : '这条记录只保存了变化面积表，没有可查看的变化图。请查看上方表格。' }
export function buildTransitionEntries(result, legend) { if (!hasTransitionSnapshot(result) || legend === null) return []; const counts = result.transition.transition_pixel_counts; const areas = result.transition.transition_area_m2; return legend.filter(item => Math.floor(item.code / 6) !== item.code % 6 && (counts[item.code] > 0 || areas[item.code] > 0)).map(item => ({ ...item, pixelCount: counts[item.code], areaM2: areas[item.code] })) }
export function transitionTotals(result) { const transition = result.transition; return { unchangedPixelCount: transition?.unchanged_pixel_count || 0, unchangedAreaM2: transition?.unchanged_area_m2 || 0, nodataPixelCount: transition?.nodata_pixel_count || 0, nodataAreaM2: transition?.nodata_area_m2 || 0 } }`
      }
    },
  }],
})

const { default: Visualization } = await server.ssrLoadModule(componentPath)
const { default: ChangeMatrixPanel } = await server.ssrLoadModule(matrixPath)
const { default: HistoryDetail } = await server.ssrLoadModule(historyPath)
const renderer = createRenderer({
  createElement: tag => ({ tag, children: [], isConnected: true }),
  createText: text => ({ text }),
  createComment: text => ({ text }),
  setText: (node, text) => { node.text = text },
  setElementText: (node, text) => { node.text = text },
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
  patchProp: (node, key, previous, value) => { node[key] = value },
  insert(node, parent, anchor = null) {
    node.parent = parent
    const index = parent.children.indexOf(anchor)
    if (index < 0) parent.children.push(node)
    else parent.children.splice(index, 0, node)
  },
  remove(node) {
    const index = node.parent.children.indexOf(node)
    if (index >= 0) node.parent.children.splice(index, 1)
  },
})

function baseResult(overrides = {}) {
  return {
    result_id: 41,
    request_id: 'request-history',
    status: 'SUCCEEDED',
    phase: 'COMPLETED',
    inputs: { before_image_id: 1, after_image_id: 2, model_id: 3 },
    periods: { before: { status: 'SUCCEEDED', result_id: 'before-1' }, after: { status: 'SUCCEEDED', result_id: 'after-1' } },
    started_at: '2026-10-09T00:00:00Z', heartbeat_at: '2026-10-09T00:00:00Z', completed_at: '2026-10-09T00:00:00Z', calculated_at: '2026-10-09T00:00:00Z',
    classes: [{ id: 0, name: '水体' }, { id: 1, name: '林地' }, { id: 2, name: '道路' }, { id: 3, name: '农田' }, { id: 4, name: '建筑' }, { id: 5, name: '裸地' }],
    before: { result_id: 'before-1' }, after: { result_id: 'after-1' },
    matrix_m2: Array.from({ length: 6 }, () => Array(6).fill(1)), common_valid_area_m2: 100,
    grid: { crs: 'EPSG:3857', transform: [1, 0, 0, 0, -1, 0], width: 2, height: 2, bounds: [0, 0, 2, 2] },
    transition: { transition_pixel_counts: [0, 2, ...Array(34).fill(0)], transition_area_m2: [0, 20000, ...Array(34).fill(0)] },
    artifacts: null,
    ...overrides,
  }
}

function mount(result, render = result => h(Visualization, {
  result, unit: 'ha', scene: 'change', resourceSource: 'current',
})) {
  const root = { children: [] }
  const currentResult = shallowRef(result)
  const app = renderer.createApp({
    render: () => render(currentResult.value),
  })
  app.component('ElButton', (_, { attrs, slots }) => h('button', attrs, slots.default?.()))
  app.directive('loading', {})
  app.mount(root)
  return { app, root, currentResult }
}

async function settle() {
  await new Promise(resolve => setImmediate(resolve))
  await nextTick()
  await new Promise(resolve => setImmediate(resolve))
  await nextTick()
}

function textOf(node) {
  return (node.text || '') + (node.children || []).map(textOf).join('')
}

function findButton(node, label) {
  if (node.tag === 'button' && textOf(node).includes(label)) return node
  for (const child of node.children || []) {
    const found = findButton(child, label)
    if (found !== null) return found
  }
  return null
}

function renderMatrix(result, unit = 'ha') {
  const state = result.status === 'PROCESSING'
    ? { kind: 'confirming', requestId: result.request_id, result }
    : { kind: 'ready', result }
  return h(ChangeMatrixPanel, {
    state, unit, canDetect: true, querying: false,
    canRetry: false, actualModel: null, selectedVersion: null, currentVersion: null,
    retryFeedback: null, retryUnavailableReason: null, inputUnavailableReason: null, disposition: undefined,
  })
}

for (const [resourceSource, scene, id, render] of [
  ['current', 'change', 'request-history', renderMatrix],
  ['history', 'changeHistory', 41, result => h(HistoryDetail, {
    result: { ...result, model_available: true }, unit: 'ha', refreshing: false, refreshError: null,
  })],
  ['history', 'change', 41, result => h(Visualization, {
    result, unit: 'ha', scene: 'change', resourceSource: 'history',
  })],
]) {
  test(`T08 ${resourceSource} 来源在 ${scene} 场景使用对应的转移图、单文件与 ZIP`, async t => {
    calls.metadata.length = 0
    calls.artifact.length = 0
    calls.render.length = 0
    calls.downloads.length = 0
    calls.scenes.length = 0
    const completedDownloads = []
    const previousDocument = globalThis.document
    globalThis.document = {
      createElement: () => ({ click() { completedDownloads.push(this.download) } }),
    }
    t.after(() => {
      if (previousDocument === undefined) delete globalThis.document
      else globalThis.document = previousDocument
    })
    const { app, root } = mount(baseResult({
      artifacts: {
        visualization_png: { filename: 'visualization.png', media_type: 'image/png' },
        legend: { filename: 'legend.json', media_type: 'application/json' },
      },
    }), render)
    t.after(() => app.unmount())

    await settle()
    assert.deepEqual(calls.metadata, [])
    assert.deepEqual(calls.render, [])
    assert.deepEqual(calls.scenes, [scene])
    assert.deepEqual(calls.artifact, [
      { source: resourceSource, id, filename: 'visualization.png' },
      { source: resourceSource, id, filename: 'legend.json' },
    ])
    assert.ok(textOf(root).includes('水体 → 林地'))
    findButton(root, '下载 PNG').onClick()
    await settle()
    findButton(root, '下载全部 ZIP').onClick()
    await settle()

    assert.deepEqual(calls.artifact.at(-1), { source: resourceSource, id, filename: 'visualization.png' })
    assert.deepEqual(calls.downloads, [{ source: resourceSource, id }])
    assert.deepEqual(completedDownloads, ['visualization.png', '变化检测结果-41.zip'])
  })
}

function mockAnimationFrames(t) {
  const previousWindow = globalThis.window
  const frames = new Map()
  let frameId = 0
  globalThis.window = {
    requestAnimationFrame(callback) {
      frameId += 1
      frames.set(frameId, callback)
      return frameId
    },
    cancelAnimationFrame: id => frames.delete(id),
  }
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  })
  return () => {
    const pending = [...frames.values()]
    frames.clear()
    pending.forEach(callback => callback())
  }
}

test('制图中完整矩阵可读可换单位，绘制和后续刷新只记录一次矩阵显示', async t => {
  const markName = 'classification-change:matrix-visible'
  const displayMarks = () => performance.getEntriesByName(markName, 'mark').map(entry => entry.detail)
  const unit = shallowRef('ha')
  const paintFrame = mockAnimationFrames(t)
  const result = baseResult({
    status: 'PROCESSING', phase: 'GENERATING_ARTIFACTS', matrix_status: 'READY', mapping_status: 'RUNNING',
    matrix_m2: Array.from({ length: 6 }, () => Array(6).fill(20000)),
  })
  performance.clearMarks(markName)
  const { app, root, currentResult } = mount(result, next => renderMatrix(next, unit.value))
  t.after(() => {
    app.unmount()
    performance.clearMarks(markName)
  })

  assert.deepEqual(displayMarks(), [])
  await settle()
  assert.match(textOf(root), /2公顷/)
  paintFrame()
  assert.deepEqual(displayMarks(), [])
  paintFrame()
  assert.deepEqual(displayMarks(), [{ requestId: result.request_id, resultId: result.result_id }])

  unit.value = 'm2'
  currentResult.value = { ...result, mapping_stage: 'VERIFYING' }
  await settle()
  assert.match(textOf(root), /20000平方米/)
  paintFrame()
  paintFrame()
  assert.equal(displayMarks().length, 1)
})

test('历史 ZIP 下载显示公开的权限错误，并保留当前地图', async t => {
  const state = globalThis.__changeVisualizationTest
  const data = new Blob([JSON.stringify({ message: '无权下载此变化结果' })], {
    type: 'application/json',
  })
  state.zipError = new AxiosError(
    'Request failed with status code 403', undefined, undefined, undefined, { status: 403, data },
  )
  const { app, root } = mount(baseResult({ artifacts: {
    visualization_png: { filename: 'visualization.png', media_type: 'image/png' },
    legend: { filename: 'legend.json', media_type: 'application/json' },
  } }), result => h(HistoryDetail, {
    result: { ...result, model_available: true }, unit: 'ha', refreshing: false, refreshError: null,
  }))
  t.after(() => {
    app.unmount()
    state.zipError = null
  })

  await settle()
  const currentLayer = layers[0]
  assert.ok(currentLayer)
  await findButton(root, '下载全部 ZIP').onClick()
  await settle()
  assert.match(textOf(root), /无权下载此变化结果/)
  assert.doesNotMatch(textOf(root), /Request failed/)
  assert.equal(layers[0], currentLayer)
  assert.equal(findButton(root, '下载全部 ZIP').disabled, false)
})

test('缺少图例时仍显示 ZIP 下载失败的具体原因', async t => {
  const state = globalThis.__changeVisualizationTest
  const data = new Blob([JSON.stringify({ message: '变化结果文件不完整' })], {
    type: 'application/json',
  })
  state.zipError = new AxiosError(
    'Request failed with status code 409', undefined, undefined, undefined, { status: 409, data },
  )
  const { app, root } = mount(baseResult({
    artifacts: { visualization_png: { filename: 'visualization.png' } },
  }))
  t.after(() => {
    app.unmount()
    state.zipError = null
  })
  await settle()
  assert.match(textOf(root), /这条结果缺少图例/)
  assert.doesNotMatch(textOf(root), /0 项|没有可显示的地物类别变化|转移统计/)
  await findButton(root, '下载全部 ZIP').onClick()
  await settle()
  assert.match(textOf(root), /变化结果文件不完整/)
})

test('补图期间仍可下载有效栅格，状态刷新不取消已发出的下载', async t => {
  const state = globalThis.__changeVisualizationTest
  const previousDocument = globalThis.document
  const downloads = []
  let completeDownload
  const inFlight = new Promise(resolve => { completeDownload = resolve })
  globalThis.document = {
    createElement: () => ({ click() { downloads.push(this.download) } }),
  }
  state.artifact = filename => filename === 'transition.tif' ? inFlight
    : new Blob([filename === 'legend.json' ? '{"transitions":[]}' : 'preview'])
  const available = { transition_geotiff: { filename: 'transition.tif' } }
  const result = baseResult({
    mapping_status: 'RUNNING', mapping_stage: 'QUEUED',
    mapping_attempt_id: '81d7cf0b-0d01-4299-9bc2-7bbec6b5f576',
    artifacts: available,
  })
  const { app, root, currentResult } = mount(result)
  t.after(() => {
    app.unmount()
    state.artifact = null
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  })
  await settle()
  assert.equal(findButton(root, '下载全部 ZIP'), null)
  assert.equal(findButton(root, '转移主图'), null)
  const file = findButton(root, '下载 GeoTIFF')
  assert.ok(file)
  void file.onClick()
  await settle()

  currentResult.value = {
    ...result, mapping_status: 'SUCCEEDED', mapping_stage: null,
    artifacts: {
      ...available, artifact_version: 'version-2',
      visualization_png: { filename: 'visualization.png' },
      legend: { filename: 'legend.json' },
    },
  }
  await settle()
  assert.ok(findButton(root, '下载全部 ZIP'))
  assert.ok(findButton(root, '转移主图'))
  completeDownload(new Blob(['tiff']))
  await settle()
  assert.deepEqual(downloads, ['transition.tif'])

  const requests = calls.artifact.length
  currentResult.value = { ...currentResult.value, mapping_message: '最新状态已核对。' }
  await settle()
  assert.equal(calls.artifact.length, requests)
})

test('T08 历史记录没有文件描述时不读取当前结果的描述或文件', async t => {
  calls.metadata.length = 0
  calls.artifact.length = 0
  artifactMetadata = null
  const { app, root } = mount(baseResult(), result => h(Visualization, {
    result, unit: 'ha', scene: 'change', resourceSource: 'history',
  }))
  t.after(() => app.unmount())
  await settle()
  assert.deepEqual(calls.metadata, [])
  assert.deepEqual(calls.artifact, [])
  assert.equal(findButton(root, '下载全部 ZIP'), null)
})

for (const [resourceSource, scene] of [['current', 'change'], ['history', 'changeHistory']]) {
  test(`T03 ${resourceSource} 开回同一结果时恢复位置，换到新结果时自动适配`, async t => {
    fits.length = 0
    globalThis.__changeVisualizationTest.savedResultId = 41
    const { app, currentResult } = mount(baseResult({
      artifacts: {
        visualization_png: { filename: 'visualization.png' },
        legend: { filename: 'legend.json' },
      },
    }), result => h(Visualization, { result, unit: 'ha', scene, resourceSource }))
    t.after(() => {
      app.unmount()
      globalThis.__changeVisualizationTest.savedResultId = null
    })
    await settle()
    assert.deepEqual(fits, [])

    currentResult.value = { ...currentResult.value, result_id: 42 }
    await settle()
    assert.deepEqual(fits, [[0, 0, 2, 2]])
  })
}

after(async () => {
  URL.createObjectURL = originalCreateObjectURL
  URL.revokeObjectURL = originalRevokeObjectURL
  await server.close()
  delete globalThis.__changeVisualizationTest
})

test('历史旧记录只显示 legacy 矩阵提示且不请求不存在的 artifact', async () => {
  calls.metadata.length = 0
  calls.artifact.length = 0
  calls.render.length = 0
  artifactMetadata = null
  const { app, root } = mount(baseResult({ transition: null, artifacts: null }), result => h(Visualization, {
    result, unit: 'ha', scene: 'changeHistory', resourceSource: 'history',
  }))
  await settle()
  assert.equal(calls.metadata.length, 0)
  assert.equal(calls.artifact.length, 0)
  assert.equal(calls.render.length, 0)
  assert.ok(textOf(root).includes('这条记录只保存了变化面积表，没有可查看的变化图。请查看上方表格。'))
  assert.equal(findButton(root, '下载全部 ZIP'), null)
  findButton(root, '前后叠加').onClick()
  await settle()
  assert.equal(calls.render.length, 0)
  app.unmount()
})

test('当前结果缺少内置文件描述时查当前元数据，叠加模式包含持久化的转移图层', async () => {
  calls.metadata.length = 0
  calls.artifact.length = 0
  calls.render.length = 0
  layers.length = 0
  fits.length = 0
  artifactMetadata = {
    artifact_version: 'change-artifacts-v1',
    visualization_png: { filename: 'visualization.png', media_type: 'image/png' },
    transition_geotiff: { filename: 'transition.tif', media_type: 'image/tiff' },
    legend: { filename: 'legend.json', media_type: 'application/json' },
  }
  const { app, root } = mount(baseResult())
  await settle()
  assert.deepEqual(calls.metadata, ['request-history'])
  assert.deepEqual(calls.artifact.map(item => item.filename), ['visualization.png', 'legend.json'])
  assert.deepEqual(calls.render, [])
  assert.ok(textOf(root).includes('水体 → 林地'))
  assert.ok(findButton(root, '下载全部 ZIP'))

  const overlay = findButton(root, '前后叠加')
  assert.ok(overlay)
  overlay.onClick()
  await settle()
  assert.deepEqual(calls.render.map(item => item.resultId), ['before-1', 'after-1'])
  assert.equal(layers.length, 3)
  assert.deepEqual(layers[2].getSource().getImageExtent(), [0, 0, 2, 2])
  assert.equal(layers[2].getSource().getProjection().getCode(), 'EPSG:3857')
  app.unmount()
})

test('转移主图不请求分类 PNG，切换单期和叠加只取所需图层并复用原视口', async () => {
  calls.render.length = 0
  layers.length = 0
  fits.length = 0
  const { app, root } = mount(baseResult({
    grid: { crs: 'EPSG:4326', bounds: [100, 30, 102, 31], width: 200, height: 100 },
    artifacts: {
      visualization_png: { filename: 'visualization.png', media_type: 'image/png', width: 400, height: 200 },
      legend: { filename: 'legend.json', media_type: 'application/json' },
    },
  }))
  try {
    await settle()
    const params = { srs: 'EPSG:4326', bbox: '100,30,102,31', width: 400, height: 200, classes: [0, 1, 2, 3, 4, 5] }
    assert.deepEqual(calls.render, [])
    assert.equal(layers.length, 1)

    findButton(root, '变化前分类').onClick()
    await settle()
    assert.deepEqual(calls.render, [{ resultId: 'before-1', params }])
    assert.equal(layers.length, 1)
    const beforeUrl = layers[0].getSource().getUrl()

    findButton(root, '转移主图').onClick()
    await settle()
    assert.equal(calls.render.length, 1)

    findButton(root, '前后叠加').onClick()
    await settle()
    assert.deepEqual(calls.render, [{ resultId: 'before-1', params }, { resultId: 'after-1', params }])
    assert.equal(layers[0].getSource().getUrl(), beforeUrl)
    assert.deepEqual(layers.map(layer => layer.getOpacity()), [0.48, 0.64, 0.88])
    for (const layer of layers.slice(0, 2)) {
      const source = layer.getSource()
      assert.equal(source.getProjection().getCode(), 'EPSG:4326')
      assert.deepEqual(source.getImageExtent(), [100, 30, 102, 31])
      assert.equal(source.getInterpolate(), false)
    }
    assert.equal(layers[2].getSource().getInterpolate(), true)
    assert.deepEqual(fits.map(extent => extent.map(Math.round)), [[11131949, 3503550, 11354588, 3632749]])
    findButton(root, '变化后分类').onClick()
    await settle()
    assert.equal(layers.length, 1)
    assert.equal(calls.render.length, 2)
  } finally {
    app.unmount()
  }
})

test('已返回的分类图独立显示，未选中的图层晚到时保留当前图层', async t => {
  const state = globalThis.__changeVisualizationTest
  const pending = Promise.withResolvers()
  state.artifact = () => pending.promise
  state.render = id => id === 'after-1'
    ? pending.promise
    : Promise.resolve(new Blob(['before'], { type: 'image/png' }))
  const { app, root } = mount(baseResult({
    artifacts: { visualization_png: { filename: 'visualization.png' } },
  }))
  t.after(() => {
    pending.resolve(new Blob(['unused'], { type: 'image/png' }))
    app.unmount()
    state.render = null
    state.artifact = null
  })

  findButton(root, '前后叠加').onClick()
  await nextTick()
  findButton(root, '变化前分类').onClick()
  await settle()
  const [beforeLayer] = layers
  assert.ok(beforeLayer, '转移主图及另一张分类图在等待时，当前分类图仍应显示')
  assert.deepEqual(beforeLayer.getSource().getImageExtent(), [0, 0, 2, 2])
  pending.resolve(new Blob(['unused'], { type: 'image/png' }))
  await settle()
  assert.deepEqual(layers, [beforeLayer], '其他图层到达时无需重新解码已显示的分类图')
})

test('主图 PNG 仍在下载时可查看先返回的图例和转移统计', async t => {
  const state = globalThis.__changeVisualizationTest
  const pendingImage = Promise.withResolvers()
  const image = new Blob(['transition'], { type: 'image/png' })
  const previousDocument = globalThis.document
  const previousCreateImageBitmap = globalThis.createImageBitmap
  const pixels = new Uint8ClampedArray([0x12, 0x34, 0x56, 255, 1, 2, 3, 255])
  globalThis.createImageBitmap = async () => ({ width: 2, height: 1, close() {} })
  globalThis.document = {
    getElementById: () => null,
    createElement: () => ({
      getContext: () => ({
        drawImage() {},
        getImageData: () => ({ data: pixels }),
        putImageData() {},
      }),
      toBlob: callback => callback(image),
    }),
  }
  state.artifact = filename => filename === 'visualization.png'
    ? pendingImage.promise
    : Promise.resolve(new Blob([JSON.stringify({ transitions: [
      { code: 1, color: '#123456', before: { id: 0, name: '水体' }, after: { id: 1, name: '林地' } },
    ] })], { type: 'application/json' }))
  const { app, root } = mount(baseResult({
    artifacts: {
      visualization_png: { filename: 'visualization.png' },
      legend: { filename: 'legend.json' },
    },
  }))
  t.after(() => {
    app.unmount()
    pendingImage.resolve(image)
    state.artifact = null
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
    if (previousCreateImageBitmap === undefined) delete globalThis.createImageBitmap
    else globalThis.createImageBitmap = previousCreateImageBitmap
  })

  await settle()
  assert.match(textOf(root), /正在加载所选图层/)
  assert.match(textOf(root), /水体 → 林地/)
  assert.equal(layers.length, 0)

  findButton(root, '水体 → 林地').onClick()
  pendingImage.resolve(image)
  await settle()
  assert.equal(layers.length, 1)
  assert.deepEqual([...pixels], [0x12, 0x34, 0x56, 255, 1, 2, 3, 31])
})

test('主图显示后图例失败，单独重试图例保留已显示的图层', async t => {
  const state = globalThis.__changeVisualizationTest
  const requests = []
  state.artifact = async filename => {
    requests.push(filename)
    if (filename !== 'legend.json') return new Blob(['image'], { type: 'image/png' })
    if (requests.length === 2) throw new Error('图例暂时不可用')
    return new Blob([JSON.stringify({ transitions: [
      { code: 1, color: '#123456', before: { id: 0, name: '水体' }, after: { id: 1, name: '林地' } },
    ] })], { type: 'application/json' })
  }
  const { app, root } = mount(baseResult({
    artifacts: {
      visualization_png: { filename: 'visualization.png' },
      legend: { filename: 'legend.json' },
    },
  }))
  t.after(() => {
    app.unmount()
    state.artifact = null
  })

  await settle()
  const [transitionLayer] = layers
  assert.ok(transitionLayer)
  findButton(root, '重试加载转移图例').onClick()
  await settle()

  assert.match(textOf(root), /水体 → 林地/)
  assert.deepEqual(layers, [transitionLayer])
  assert.deepEqual(requests, ['visualization.png', 'legend.json', 'legend.json'])
})

for (const [failingFile, loadingFile, retryLabel] of [
  ['visualization.png', 'legend.json', '重试加载变化结果图'],
  ['legend.json', 'visualization.png', '重试加载转移图例'],
]) {
  test(`${failingFile} 失败后无需等待 ${loadingFile} 即可单独重试`, async t => {
    const state = globalThis.__changeVisualizationTest
    const pending = Promise.withResolvers()
    const image = new Blob(['image'], { type: 'image/png' })
    const legend = new Blob(['{"transitions":[]}'], { type: 'application/json' })
    const files = { 'visualization.png': image, 'legend.json': legend }
    const requests = []
    state.artifact = async filename => {
      const first = !requests.includes(filename)
      requests.push(filename)
      if (filename === loadingFile) return pending.promise
      if (first) throw new Error('文件暂时不可用')
      return files[filename]
    }
    const { app, root } = mount(baseResult({
      artifacts: {
        visualization_png: { filename: 'visualization.png' },
        legend: { filename: 'legend.json' },
      },
    }))
    t.after(() => {
      app.unmount()
      pending.resolve(files[loadingFile])
      state.artifact = null
    })

    await settle()
    const retry = findButton(root, retryLabel)
    assert.ok(retry)
    retry.onClick()
    await settle()
    assert.deepEqual(requests, ['visualization.png', 'legend.json', failingFile])
    assert.equal(findButton(root, retryLabel), null)

    pending.resolve(files[loadingFile])
    await settle()
    assert.equal(layers.length, 1)
    assert.match(textOf(root), /实际转移图例0 项/)
  })
}

test('转移主图进入页面后一帧按结果和制图批次各记录一次显示时间', async t => {
  const markName = 'classification-change:transition-map-visible'
  const displayMarks = () => performance.getEntriesByName(markName, 'mark').map(entry => entry.detail)
  const paintFrame = mockAnimationFrames(t)
  const canvas = { isConnected: false }
  const renderLayer = () => layers[0].dispatchEvent({ type: 'postrender', context: { canvas } })
  const result = baseResult({
    mapping_status: 'SUCCEEDED',
    mapping_attempt_id: 'mapping-1',
    artifacts: {
      visualization_png: { filename: 'visualization.png' },
      legend: { filename: 'legend.json' },
    },
  })
  const first = { requestId: result.request_id, resultId: result.result_id, mappingAttemptId: 'mapping-1' }
  performance.clearMarks(markName)
  const { app, root, currentResult } = mount(result)
  t.after(() => {
    app.unmount()
    performance.clearMarks(markName)
  })

  await settle()
  assert.deepEqual(displayMarks(), [])
  renderLayer()
  renderLayer()
  assert.deepEqual(displayMarks(), [])
  paintFrame()
  assert.deepEqual(displayMarks(), [])
  renderLayer()
  canvas.isConnected = true
  paintFrame()
  assert.deepEqual(displayMarks(), [first])

  findButton(root, '变化后分类').onClick()
  await settle()
  renderLayer()
  findButton(root, '转移主图').onClick()
  await settle()
  renderLayer()
  paintFrame()
  assert.deepEqual(displayMarks(), [first])

  currentResult.value = { ...result, mapping_attempt_id: 'mapping-2' }
  await settle()
  assert.deepEqual(displayMarks(), [first])
  renderLayer()
  paintFrame()
  assert.deepEqual(displayMarks(), [first, { ...first, mappingAttemptId: 'mapping-2' }])

  currentResult.value = { ...result, mapping_attempt_id: 'mapping-3' }
  await settle()
  renderLayer()
  currentResult.value = { ...result, mapping_attempt_id: 'mapping-4' }
  await settle()
  paintFrame()
  assert.deepEqual(displayMarks().map(mark => mark.mappingAttemptId), ['mapping-1', 'mapping-2'])

  renderLayer()
  paintFrame()
  assert.deepEqual(displayMarks().map(mark => mark.mappingAttemptId), ['mapping-1', 'mapping-2', 'mapping-4'])
})

test('切换结果后旧 PNG 到达时不覆盖当前主图或增加显示计时', async t => {
  const state = globalThis.__changeVisualizationTest
  const oldImage = Promise.withResolvers()
  const markName = 'classification-change:transition-map-visible'
  const paintFrame = mockAnimationFrames(t)
  const image = new Blob(['image'], { type: 'image/png' })
  state.artifact = filename => filename === 'old.png' ? oldImage.promise : Promise.resolve(image)
  performance.clearMarks(markName)
  const result = baseResult({
    mapping_status: 'SUCCEEDED',
    artifacts: { visualization_png: { filename: 'old.png' } },
  })
  const { app, currentResult } = mount(result)
  t.after(() => {
    app.unmount()
    oldImage.resolve(image)
    state.artifact = null
    performance.clearMarks(markName)
  })

  const nextResult = {
    ...result, result_id: 42, request_id: 'request-current',
    artifacts: { visualization_png: { filename: 'new.png' } },
  }
  currentResult.value = nextResult
  await settle()
  const [currentLayer] = layers
  assert.ok(currentLayer)

  oldImage.resolve(image)
  await settle()
  assert.deepEqual(layers, [currentLayer])
  assert.deepEqual(performance.getEntriesByName(markName, 'mark'), [])

  currentLayer.dispatchEvent({ type: 'postrender', context: { canvas: { isConnected: true } } })
  paintFrame()
  assert.deepEqual(performance.getEntriesByName(markName, 'mark').map(entry => entry.detail), [
    { requestId: nextResult.request_id, resultId: nextResult.result_id },
  ])
})

test('转移图例返回前保留分类图，不提前显示空图例或空统计', async t => {
  const state = globalThis.__changeVisualizationTest
  const pendingLegend = Promise.withResolvers()
  state.artifact = filename => filename === 'legend.json'
    ? pendingLegend.promise
    : Promise.resolve(new Blob(['transition'], { type: 'image/png' }))
  const legendBlob = new Blob([JSON.stringify({ transitions: [
    { code: 1, color: '#123456', before: { id: 0, name: '水体' }, after: { id: 1, name: '林地' } },
  ] })], { type: 'application/json' })
  const { app, root } = mount(baseResult({
    artifacts: {
      visualization_png: { filename: 'visualization.png' },
      legend: { filename: 'legend.json' },
    },
  }))
  t.after(() => {
    app.unmount()
    pendingLegend.resolve(legendBlob)
    state.artifact = null
  })

  findButton(root, '变化前分类').onClick()
  await settle()
  const [classification] = layers
  assert.ok(classification)
  assert.match(textOf(root), /正在加载转移图例/)
  assert.doesNotMatch(textOf(root), /0 项|没有可显示的地物类别变化|转移统计/)

  pendingLegend.resolve(legendBlob)
  await settle()
  assert.match(textOf(root), /实际转移图例1 项/)
  assert.match(textOf(root), /水体 → 林地/)
  assert.match(textOf(root), /转移统计/)
  assert.deepEqual(layers, [classification])
})

test('单期分类图失败时保留另一张图和转移结果', async () => {
  calls.metadata.length = 0
  calls.artifact.length = 0
  calls.render.length = 0
  layers.length = 0
  globalThis.__changeVisualizationTest.failRender = 'after-1'
  artifactMetadata = {
    visualization_png: { filename: 'visualization.png', media_type: 'image/png' },
    legend: { filename: 'legend.json', media_type: 'application/json' },
  }
  const { app, root } = mount(baseResult())
  await settle()
  assert.ok(textOf(root).includes('水体 → 林地'))
  findButton(root, '前后叠加').onClick()
  await settle()
  assert.ok(findButton(root, '重试变化后分类'))
  const before = findButton(root, '变化前分类')
  assert.ok(before)
  before.onClick()
  await nextTick()
  assert.equal(layers.length, 1)
  app.unmount()
  globalThis.__changeVisualizationTest.failRender = null
})

for (const [period, label] of [['before', '变化前分类'], ['after', '变化后分类']]) {
  test(`${label}失败有独立提示，重试仅加载该期且恢复图层`, async () => {
    calls.render.length = 0
    calls.artifact.length = 0
    layers.length = 0
    globalThis.__changeVisualizationTest.failRender = `${period}-1`
    artifactMetadata = {
      visualization_png: { filename: 'visualization.png', media_type: 'image/png' },
      legend: { filename: 'legend.json', media_type: 'application/json' },
    }
    const { app, root } = mount(baseResult())
    try {
      findButton(root, label).onClick()
      await settle()
      assert.ok(textOf(root).includes(`${label.replace("分类", "的分类图")}暂时打不开`))
      assert.equal(layers.length, 0)
      const retry = findButton(root, `重试${label}`)
      assert.ok(retry)
      retry.onClick()
      await settle()
      assert.ok(textOf(root).includes(`${label.replace("分类", "的分类图")}暂时打不开`), '重试仍失败时保留恢复入口')

      let resolveRender
      globalThis.__changeVisualizationTest.render = () => new Promise(resolve => { resolveRender = resolve })
      const retryAgain = findButton(root, `重试${label}`)
      retryAgain.onClick()
      retryAgain.onClick()
      await nextTick()
      assert.equal(retryAgain.disabled, true)
      assert.deepEqual(calls.render.map(call => call.resultId), Array(3).fill(`${period}-1`))
      resolveRender(new Blob(['recovered'], { type: 'image/png' }))
      await settle()
      assert.equal(layers.length, 1)
      assert.ok(!textOf(root).includes(`${label.replace("分类", "的分类图")}暂时打不开`))
      assert.equal(findButton(root, `重试${label}`), null)
      assert.equal(calls.artifact.length, 2, '重试不重复加载转移图和图例')
      globalThis.__changeVisualizationTest.render = null
      findButton(root, '前后叠加').onClick()
      await settle()
      assert.equal(layers.length, 3)
    } finally {
      app.unmount()
      globalThis.__changeVisualizationTest.failRender = null
      globalThis.__changeVisualizationTest.render = null
    }
  })
}

test('已有分类图遇到资源占用时只提示一次，明确保留结果和如何重试', async () => {
  const state = globalThis.__changeVisualizationTest
  state.render = async id => {
    if (id === 'before-1') throw new AxiosError('Request failed with status code 409', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 409,
      data: { code: 409, message: '识别资源暂时繁忙', data: { error_code: 'RESOURCE_BUSY', status: 'SUCCEEDED', retryable: true, auto_retry: false } },
    })
    return new Blob(['class'], { type: 'image/png' })
  }
  const { app, root } = mount(baseResult())
  try {
    findButton(root, '变化前分类').onClick()
    await settle()
    const pageText = textOf(root)
    assert.equal(pageText.match(/变化前的分类图暂时打不开/g)?.length, 1)
    assert.match(pageText, /识别结果已保存。变化前的分类图暂时打不开，请稍后点“重试变化前分类”。/)
    assert.doesNotMatch(pageText, /Request failed|409/)
    state.render = null
    findButton(root, '重试变化前分类').onClick()
    await settle()
    assert.doesNotMatch(textOf(root), /变化前的分类图暂时打不开/)
  } finally {
    app.unmount()
    state.render = null
  }
})

test('切换结果后丢弃旧分类图重试响应，卸载后不创建图片 URL', async () => {
  globalThis.__changeVisualizationTest.failRender = 'before-1'
  const { app, root, currentResult } = mount(baseResult())
  let unmounted = false
  try {
    findButton(root, '变化前分类').onClick()
    await settle()
    let resolveOld
    globalThis.__changeVisualizationTest.render = () => new Promise(resolve => { resolveOld = resolve })
    const retry = findButton(root, '重试变化前分类')
    assert.ok(retry)
    retry.onClick()
    globalThis.__changeVisualizationTest.render = null
    globalThis.__changeVisualizationTest.failRender = null
    currentResult.value = baseResult({ before: { result_id: 'before-2' }, after: { result_id: 'after-2' } })
    await settle()
    const sequence = urlSequence
    resolveOld(new Blob(['old']))
    await settle()
    assert.equal(urlSequence, sequence)
    assert.ok(!textOf(root).includes('加载失败'))

    const pending = []
    globalThis.__changeVisualizationTest.render = () => new Promise(resolve => { pending.push(resolve) })
    currentResult.value = baseResult()
    await nextTick()
    assert.equal(pending.length, 1)
    app.unmount()
    unmounted = true
    const unmountedSequence = urlSequence
    for (const resolve of pending) resolve(new Blob(['late']))
    await settle()
    assert.equal(urlSequence, unmountedSequence)
  } finally {
    if (!unmounted) app.unmount()
    globalThis.__changeVisualizationTest.failRender = null
    globalThis.__changeVisualizationTest.render = null
  }
})

test('两期分类图均失败时分别重试，保留转移图和另一项失败提示', async () => {
  globalThis.__changeVisualizationTest.render = async () => { throw new Error('分类图不可用') }
  const { app, root } = mount(baseResult())
  try {
    findButton(root, '前后叠加').onClick()
    await settle()
    assert.ok(findButton(root, '重试变化前分类'))
    assert.ok(findButton(root, '重试变化后分类'))
    assert.equal(layers.length, 1)
    globalThis.__changeVisualizationTest.render = null
    findButton(root, '重试变化前分类').onClick()
    await settle()
    assert.equal(findButton(root, '重试变化前分类'), null)
    assert.ok(findButton(root, '重试变化后分类'))
    findButton(root, '变化前分类').onClick()
    await nextTick()
    assert.equal(layers.length, 1)
  } finally {
    app.unmount()
    globalThis.__changeVisualizationTest.render = null
  }
})
