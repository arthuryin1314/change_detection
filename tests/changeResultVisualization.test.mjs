import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { setImmediate } from 'node:timers'
import { createServer } from 'vite'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createRenderer, h, nextTick, shallowRef } from 'vue'

const componentPath = fileURLToPath(new URL('../src/views/change/components/ChangeResultVisualization.vue', import.meta.url))
const calls = { metadata: [], artifact: [], render: [] }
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

globalThis.__changeVisualizationTest = { calls, map, get artifactMetadata() { return artifactMetadata }, failRender: null, render: null }
const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL
let urlSequence = 0
URL.createObjectURL = () => `blob:change-visualization-${++urlSequence}`
URL.revokeObjectURL = () => {}

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true, hmr: false },
  plugins: [{
    name: 'change-visualization-component-test',
    enforce: 'pre',
    resolveId(id) {
      const normalized = id.replaceAll('\\', '/')
      if (id === '@/api/change/classification' || normalized.endsWith('/src/api/change/classification')) return '\0change-test:change-results'
      if (id === '@/api/identification/results' || normalized.endsWith('/src/api/identification/results')) return '\0change-test:identification-results'
      if (id === '@/components/map/BaseOlMap.vue' || normalized.endsWith('/src/components/map/BaseOlMap.vue')) return '\0change-test:base-map'
      if (id === '@/utils/result/areaUnits' || normalized.endsWith('/src/utils/result/areaUnits')) return '\0change-test:area-units'
      if (
        id === '@/utils/change/changeResultVisualization'
        || normalized.endsWith('/src/utils/change/changeResultVisualization')
      ) {
        return '\0change-test:visual-utils'
      }
    },
    load(id) {
      if (id === componentPath || id.replaceAll('\\', '/') === componentPath.replaceAll('\\', '/')) {
        return readFile(componentPath, 'utf8').then(source => {
          const { descriptor } = parse(source)
          return compileScript(descriptor, { id: 'change-visualization-test', inlineTemplate: true }).content
        })
      }
      if (id === '\0change-test:change-results') {
        return `export async function getChangeResultArtifacts(requestId) { globalThis.__changeVisualizationTest.calls.metadata.push(requestId); return globalThis.__changeVisualizationTest.artifactMetadata }
export async function getChangeResultArtifact(requestId, filename) { globalThis.__changeVisualizationTest.calls.artifact.push({ requestId, filename }); if (filename === 'legend.json') return new Blob([JSON.stringify({ transitions: [{ code: 1, color: '#123456', before: { id: 0, name: '水体' }, after: { id: 1, name: '林地' } }] })], { type: 'application/json' }); return new Blob(['png'], { type: 'image/png' }) }
export async function getChangeHistoryArtifact() { return new Blob(['artifact']) }
export async function getChangeResultDownloadZip() { return new Blob(['zip']) }
export async function getChangeHistoryDownloadZip() { return new Blob(['zip']) }`
      }
      if (id === '\0change-test:identification-results') {
        return `export async function renderIdentificationResult(resultId, params) { const state = globalThis.__changeVisualizationTest; state.calls.render.push({ resultId, params }); if (state.render !== null) return state.render(resultId); if (state.failRender === resultId) throw new Error('分类图不可用'); return new Blob(['class'], { type: 'image/png' }) }`
      }
      if (id === '\0change-test:base-map') {
        return `import { defineComponent, h, onMounted } from 'vue'; export default defineComponent({ emits: ['ready'], setup(_, { emit }) { onMounted(() => emit('ready', globalThis.__changeVisualizationTest.map)); return () => h('div') } })`
      }
      if (id === '\0change-test:area-units') {
        return `export const AREA_UNIT_LABELS = { m2: '平方米', ha: '公顷', km2: '平方公里' }; export function formatAreaFromM2(value, unit) { return unit === 'm2' ? String(value) : unit === 'ha' ? String(value / 10000) : String(value / 1000000) }`
      }
      if (id === '\0change-test:visual-utils') {
        return `export function hasTransitionSnapshot(result) { const transition = result.transition; return transition !== null && transition !== undefined && Array.isArray(transition.transition_pixel_counts) && transition.transition_pixel_counts.length === 36 && Array.isArray(transition.transition_area_m2) && transition.transition_area_m2.length === 36 }
export function legacyTransitionMessage(result) { return hasTransitionSnapshot(result) ? '' : '该历史结果仅保存旧版变化矩阵，暂无多值转移结果' }
export function buildTransitionEntries(result, legend) { if (!hasTransitionSnapshot(result) || legend === null) return []; const counts = result.transition.transition_pixel_counts; const areas = result.transition.transition_area_m2; return legend.filter(item => Math.floor(item.code / 6) !== item.code % 6 && (counts[item.code] > 0 || areas[item.code] > 0)).map(item => ({ ...item, pixelCount: counts[item.code], areaM2: areas[item.code] })) }
export function transitionTotals(result) { const transition = result.transition; return { unchangedPixelCount: transition?.unchanged_pixel_count || 0, unchangedAreaM2: transition?.unchanged_area_m2 || 0, nodataPixelCount: transition?.nodata_pixel_count || 0, nodataAreaM2: transition?.nodata_area_m2 || 0 } }`
      }
    },
    async transform(code, id) {
      if (id.split('?')[0].replaceAll('\\', '/') === componentPath.replaceAll('\\', '/')) {
        const { transformWithEsbuild } = await import('vite')
        return transformWithEsbuild(code, componentPath + '.ts', { loader: 'ts' })
      }
    },
  }],
})

const { default: Visualization } = await server.ssrLoadModule(componentPath)
const renderer = createRenderer({
  createElement: tag => ({ tag, children: [] }),
  createText: text => ({ text }),
  createComment: text => ({ text }),
  setText: (node, text) => { node.text = text },
  setElementText: (node, text) => { node.text = text },
  parentNode: node => node.parent,
  nextSibling: () => null,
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

function mount(result) {
  const root = { children: [] }
  const currentResult = shallowRef(result)
  const app = renderer.createApp({ render: () => h(Visualization, { result: currentResult.value, unit: 'ha', scene: 'identificationHistory' }) })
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
  const { app, root } = mount(baseResult({ transition: null, artifacts: null }))
  await settle()
  assert.equal(calls.metadata.length, 0)
  assert.equal(calls.artifact.length, 0)
  assert.equal(calls.render.length, 0)
  assert.ok(textOf(root).includes('该历史结果仅保存旧版变化矩阵，暂无多值转移结果'))
  assert.equal(findButton(root, '下载全部 ZIP'), null)
  app.unmount()
})

test('历史新记录读取持久化 artifact，图例缺失不使用前端 fallback，叠加模式包含转移层', async () => {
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
  assert.deepEqual(calls.render.map(item => item.resultId), ['before-1', 'after-1'])
  assert.ok(textOf(root).includes('水体 → 林地'))
  assert.ok(findButton(root, '下载全部 ZIP'))

  const overlay = findButton(root, '前后叠加')
  assert.ok(overlay)
  overlay.onClick()
  await nextTick()
  assert.equal(layers.length, 3)
  assert.deepEqual(layers[2].getSource().getImageExtent(), [0, 0, 2, 2])
  assert.equal(layers[2].getSource().getProjection().getCode(), 'EPSG:3857')
  app.unmount()
})

test('前后期分类 PNG 按原结果网格请求和叠加，切换模式沿用底图视口', async () => {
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
    assert.deepEqual(calls.render, [{ resultId: 'before-1', params }, { resultId: 'after-1', params }])

    findButton(root, '前后叠加').onClick()
    await nextTick()
    assert.deepEqual(layers.map(layer => layer.getOpacity()), [0.48, 0.64, 0.88])
    for (const layer of layers.slice(0, 2)) {
      const source = layer.getSource()
      assert.equal(source.getProjection().getCode(), 'EPSG:4326')
      assert.deepEqual(source.getImageExtent(), [100, 30, 102, 31])
      assert.equal(source.getInterpolate(), false)
    }
    assert.equal(layers[2].getSource().getInterpolate(), true)
    assert.deepEqual(fits.map(extent => extent.map(Math.round)), [[11131949, 3503550, 11354588, 3632749]])
  } finally {
    app.unmount()
  }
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
      await settle()
      assert.ok(textOf(root).includes(`${label}加载失败`))
      findButton(root, label).onClick()
      await nextTick()
      assert.equal(layers.length, 0)
      const retry = findButton(root, `重试${label}`)
      assert.ok(retry)
      retry.onClick()
      await settle()
      assert.ok(textOf(root).includes(`${label}加载失败`), '重试仍失败时保留恢复入口')

      let resolveRender
      globalThis.__changeVisualizationTest.render = () => new Promise(resolve => { resolveRender = resolve })
      const retryAgain = findButton(root, `重试${label}`)
      retryAgain.onClick()
      retryAgain.onClick()
      await nextTick()
      assert.equal(retryAgain.disabled, true)
      assert.deepEqual(calls.render.map(call => call.resultId), ['before-1', 'after-1', `${period}-1`, `${period}-1`])
      resolveRender(new Blob(['recovered'], { type: 'image/png' }))
      await settle()
      assert.equal(layers.length, 1)
      assert.ok(!textOf(root).includes(`${label}加载失败`))
      assert.equal(findButton(root, `重试${label}`), null)
      assert.equal(calls.artifact.length, 2, '重试不重复加载转移图和图例')
      findButton(root, '前后叠加').onClick()
      await nextTick()
      assert.equal(layers.length, 3)
    } finally {
      app.unmount()
      globalThis.__changeVisualizationTest.failRender = null
      globalThis.__changeVisualizationTest.render = null
    }
  })
}

test('切换结果后丢弃旧分类图重试响应，卸载后不创建图片 URL', async () => {
  globalThis.__changeVisualizationTest.failRender = 'before-1'
  const { app, root, currentResult } = mount(baseResult())
  let unmounted = false
  try {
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
