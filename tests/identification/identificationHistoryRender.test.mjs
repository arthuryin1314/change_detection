import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createRenderer, h, nextTick, shallowRef, unref } from 'vue'
import { get as getProjection } from 'ol/proj.js'
import { createTestServer } from '../support/vite.mjs'

const componentPath = fileURLToPath(new URL('../../src/views/identification/history/components/IdentificationHistoryDetail.vue', import.meta.url))
const legendPath = fileURLToPath(new URL('../../src/components/identification/LegendPanel.vue', import.meta.url))
const displayPath = fileURLToPath(new URL('../../src/composables/identification/useClassificationDisplay.ts', import.meta.url))
const legendConfigPath = fileURLToPath(new URL('../../src/utils/identification/classificationLegend.ts', import.meta.url))
const classificationColorsPath = fileURLToPath(new URL('../../src/utils/result/classificationColors.ts', import.meta.url))
const classificationRenderPath = fileURLToPath(new URL('../../src/utils/map/classificationRender.ts', import.meta.url))
const summaryPath = fileURLToPath(new URL('../../src/components/result/ResultSourceSummary.vue', import.meta.url))
const resolutionPath = fileURLToPath(new URL('../../src/utils/image/resolution.ts', import.meta.url))
const exportPath = fileURLToPath(new URL('../../src/components/result/ResultVectorExport.vue', import.meta.url))
const vectorDisplayPath = fileURLToPath(new URL('../../src/utils/result/vectorExport.ts', import.meta.url))
const apiErrorPath = fileURLToPath(new URL('../../src/utils/http/apiError.ts', import.meta.url))
const identificationArtifactsPath = fileURLToPath(new URL('../../src/utils/result/identificationArtifacts.ts', import.meta.url))
const modelVersionPath = fileURLToPath(new URL('../../src/utils/model/resultModel.ts', import.meta.url))
const compiledComponents = [componentPath, legendPath, summaryPath, exportPath].map(path => path.replaceAll('\\', '/'))
const calls = []
const vectorCalls = []
const layers = []
const fits = []
const fitOptions = []
const map = {
  getView: () => ({
    getProjection: () => getProjection('EPSG:3857'),
    fit(extent, options) {
      fits.push(extent)
      fitOptions.push(options)
    },
  }),
  addLayer: layer => layers.push(layer), removeLayer: () => {},
}
globalThis.__historyRenderTest = { calls, map, vectorCalls, savedResultId: null, render: null }
const stub = 'import { defineComponent, h } from "vue"; export default defineComponent({ setup(_, { slots }) { return () => h("div", slots.default ? slots.default() : []) } })'
const server = await createTestServer({
  resolve: { alias: {} },
  server: { hmr: false },
  plugins: [{
    name: 'history-render-component-test',
    enforce: 'pre',
    resolveId(id) {
      if (id === '@/components/identification/LegendPanel.vue') return legendPath
      if (id === '@/composables/identification/useClassificationDisplay') return displayPath
      if (id === '@/utils/identification/classificationLegend') return legendConfigPath
      if (id === '@/utils/result/classificationColors') return classificationColorsPath
      if (id === '@/utils/map/classificationRender') return classificationRenderPath
      if (id === '@/components/result/ResultSourceSummary.vue') return summaryPath
      if (id === '@/utils/image/resolution') return resolutionPath
      if (id === '@/components/result/ResultVectorExport.vue') return exportPath
      if (id === '@/utils/result/vectorExport') return vectorDisplayPath
      if (id === '@/utils/http/apiError') return apiErrorPath
      if (id === '@/utils/result/identificationArtifacts') return identificationArtifactsPath
      if (id === '@/utils/model/resultModel') return modelVersionPath
      if (id.startsWith('@/')) return '\0history-test:' + id
    },
    async load(id) {
      if (compiledComponents.includes(id.replaceAll('\\', '/'))) {
        const { descriptor } = parse(await readFile(id, 'utf8'))
        return compileScript(descriptor, { id: 'history-test', inlineTemplate: true }).content
      }
      if (!id.startsWith('\0history-test:')) return
      if (id.endsWith('BaseOlMap.vue')) return `import { defineComponent, onBeforeUnmount, onMounted, h } from "vue";
        export default defineComponent({ props: { viewKey: String }, emits: ["ready", "destroyed"], setup(props, { emit }) {
          onMounted(() => { const { map, savedResultId } = globalThis.__historyRenderTest; emit("ready", map, props.viewKey === savedResultId) });
          onBeforeUnmount(() => emit("destroyed"));
          return () => h("div");
        } })`
      if (id.endsWith('.vue')) return stub
      if (id.endsWith('api/identification/results')) return `export async function renderIdentificationResult(id, params, signal) { const state = globalThis.__historyRenderTest; state.calls.push({ id, params }); return state.render === null ? new Blob(["png"]) : state.render(id, params, signal) }`
      if (id.endsWith('stores/vectorExports')) return `import { shallowReactive } from 'vue';
        export const useVectorExportsStore = () => {
          const host = globalThis.__historyRenderTest;
          const items = shallowReactive(new Map(host.cachedVector ? [['gpkg', host.cachedVector]] : []));
          return {
            item: query => items.get(query.format),
            lookup: async query => {
              if (host.cachedVector?.result_id === query.result_id) {
                if (host.cachedVectorExpired) items.set(query.format, { ...host.cachedVector, status: 'expired' });
                return;
              }
              if (query.result_id === 'source-deleted') throw { isAxiosError: true, response: { status: 404 } };
              if (query.result_id === 'awaiting-export') return;
              if (query.result_id !== 'history-vector') return;
              globalThis.__historyRenderTest.vectorCalls.push(['query', query]);
              items.set(query.format, { ...query, id: query.format === 'gpkg' ? 10 : 11,
                status: query.format === 'gpkg' ? 'ready' : 'expired',
                expires_at: new Date(Date.now() + 3600000).toISOString(), size_bytes: 500, reason: null });
            },
            download: async id => { globalThis.__historyRenderTest.vectorCalls.push(['download', id]) },
            submit: async query => {
              globalThis.__historyRenderTest.vectorCalls.push(['submit', query]);
              const item = { ...query, id: 12, status: 'queued', expires_at: null, size_bytes: null, reason: null };
              items.set(query.format, item);
              return item;
            },
          }
        }`
      if (id.endsWith('api/image/catalog')) return 'export const getImageDetails = () => {}'
      if (id === '\0history-test:@/composables/history/useHistoryImagePreview') return 'export const useHistoryImagePreview = () => ({ view: { value: { visible: false, image: null } }, open() {}, close() {} })'
    },
    async transform(code, id) {
      if (compiledComponents.includes(id.split('?')[0].replaceAll('\\', '/'))) {
        const { transformWithEsbuild } = await import('vite')
        return transformWithEsbuild(code, componentPath + '.ts', { loader: 'ts' })
      }
    },
  }],
})
const { default: Detail } = await server.ssrLoadModule(componentPath)
const renderer = createRenderer({
  createElement: tag => ({ tag, children: [] }), createText: text => ({ text }), createComment: text => ({ text }),
  setText: (node, text) => { node.text = text }, setElementText: (node, text) => { node.text = text },
  parentNode: node => node.parent, nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
  patchProp: (node, key, previous, value) => { node[key] = value },
  insert(node, parent, anchor = null) {
    node.parent = parent
    const index = parent.children.indexOf(anchor)
    if (index < 0) parent.children.push(node)
    else parent.children.splice(index, 0, node)
  },
  remove(node) { node.parent.children.splice(node.parent.children.indexOf(node), 1) },
})
const detail = {
  model_available: true,
  source_image_id: 1, image_content_sha256: 'image-sha256',
  identity_sha256: 'saved-result-identity',
  result_id: 'result-1', status: 'SUCCEEDED', source: null, classes: [{ id: 0 }, { id: 1 }],
  completed_at: null, area_completed_at: null, area_status: 'SUCCEEDED', class_area_m2: [1, 2, 0, 0, 0, 0],
  render_status: 'AVAILABLE', render_error: null, crs_label: 'EPSG:4528 · CGCS2000 / 3-degree Gauss-Kruger zone 40',
  grid: { crs: 'EPSG:4528', bounds: [40558753.6, 3571462.4, 40558755.2, 3571463.2], width: 2, height: 1, resolution: [0.8, 0.8] },
  render_grid: { crs: 'EPSG:3857', bounds: [13000000, 3700000, 13002000, 3701000] },
}
const mounted = []
function mount(data, onOpenOriginal) {
  const root = { children: [] }
  const app = renderer.createApp({ render: () => h(Detail, { detail: unref(data), unit: 'm2', onOpenOriginal }) })
  for (const name of ['el-tag', 'el-button', 'el-card', 'el-checkbox', 'el-checkbox-group', 'el-slider']) {
    app.component(name, (_, { attrs, slots }) => h(name, attrs, [slots.header?.(), slots.default?.()]))
  }
  app.directive('loading', {})
  app.mount(root)
  mounted.push(app)
  return root
}
async function settle() { await new Promise(resolve => setImmediate(resolve)); await nextTick() }
function textOf(node) { return (node.text || '') + (node.children || []).map(textOf).join('') }
function nodes(node) { return [node, ...(node.children || []).flatMap(nodes)] }
test.after(async () => { mounted.forEach(app => app.unmount()); await server.close(); delete globalThis.__historyRenderTest })

test('历史图使用后端展示坐标请求 PNG，并以相同范围叠加和定位', async () => {
  const root = mount(detail)
  await settle()
  assert.equal(calls[0].params.srs, 'EPSG:3857')
  assert.equal(calls[0].params.bbox, detail.render_grid.bounds.join(','))
  assert.equal(calls[0].params.width / calls[0].params.height, 2)
  assert.deepEqual(layers[0].getSource().getImageExtent(), detail.render_grid.bounds)
  assert.equal(layers[0].getSource().getProjection().getCode(), 'EPSG:3857')
  assert.equal(layers[0].getSource().getInterpolate(), false)
  assert.deepEqual(fits[0], detail.render_grid.bounds)
  assert.ok(!textOf(root).includes('getCode'))
})

test('历史详情保留实际版本状态并能打开原任务', async () => {
  const opened = []
  const root = mount({
    ...detail, task_id: 43,
    model: { id: 10, name: '地物模型', version_id: 20, version: '1.0', status: 'RETAINED' },
  }, (...target) => opened.push(target))
  await settle()
  assert.match(textOf(root), /1\.0.*非当前版本/)
  const button = nodes(root).find(node => node.tag === 'el-button' && textOf(node).trim() === '回到原任务')
  button.onClick()
  assert.deepEqual(opened, [[detail.result_id, 43]])
})

test('历史详情可取消道路、全部隐藏，再勾回同一记录', async () => {
  const count = calls.length
  const root = mount(detail)
  await settle()

  const legend = () => nodes(root).find(node => node.tag === 'el-checkbox-group')
  assert.ok(legend())
  assert.ok(textOf(root).includes('其他（透明背景）'))
  const selected = ['buildingStructure', 'water', 'planting', 'forest', 'road']
  assert.deepEqual(legend().modelValue, selected)

  const setChecked = values => legend()['onUpdate:modelValue'](values)
  setChecked(selected.slice(0, 4))
  await settle()
  nodes(root).find(node => node.tag === 'el-checkbox' && textOf(node).trim() === '全选').onChange(false)
  await settle()
  assert.ok(textOf(root).includes('已隐藏全部地物'))
  setChecked(['road'])
  await settle()

  assert.deepEqual(calls.slice(count).map(({ id, params }) => [id, params.classes]), [
    [detail.result_id, [5, 1, 4, 2, 3]], [detail.result_id, [5, 1, 4, 2]], [detail.result_id, [3]],
  ])
})

test('T03 重开同一识别记录时显示图层并保留视角，打开另一条记录时重新定位', async () => {
  const fitCount = fits.length
  const layerCount = layers.length
  const callCount = calls.length
  const selected = shallowRef(detail)
  globalThis.__historyRenderTest.savedResultId = detail.result_id
  try {
    mount(selected)
    await settle()
    assert.equal(fits.length, fitCount)
    assert.equal(layers.length, layerCount + 1)

    const bounds = [11000000, 3200000, 11003000, 3201000]
    selected.value = {
      ...detail,
      result_id: 'another-result',
      render_grid: { ...detail.render_grid, bounds },
    }
    await settle()
    assert.deepEqual(calls.slice(callCount).map(call => [call.id, call.params.bbox]), [
      [detail.result_id, detail.render_grid.bounds.join(',')],
      ['another-result', bounds.join(',')],
    ])
    assert.deepEqual(fits.slice(fitCount), [bounds])
    assert.deepEqual(layers.at(-1).getSource().getImageExtent(), bounds)
  } finally {
    globalThis.__historyRenderTest.savedResultId = null
  }
})

test('切换历史记录后，前一条记录的迟到分类图不会覆盖新地图', async t => {
  const state = globalThis.__historyRenderTest
  const old = Promise.withResolvers()
  const image = new Blob(['png'], { type: 'image/png' })
  const count = layers.length
  const selected = shallowRef(detail)
  state.render = id => id === detail.result_id ? old.promise : Promise.resolve(image)
  t.after(() => {
    state.render = null
    old.resolve(image)
  })

  mount(selected)
  await settle()
  assert.equal(layers.length, count)
  const bounds = [11000000, 3200000, 11003000, 3201000]
  selected.value = { ...detail, result_id: 'new-result', render_grid: { ...detail.render_grid, bounds } }
  await settle()
  assert.equal(layers.length, count + 1)
  assert.deepEqual(layers.at(-1).getSource().getImageExtent(), bounds)

  old.resolve(image)
  await settle()
  assert.equal(layers.length, count + 1)
  assert.deepEqual(layers.at(-1).getSource().getImageExtent(), bounds)
})

test('打开识别历史时先定位，分类图返回时按相同范围添加图层', async t => {
  const state = globalThis.__historyRenderTest
  const pending = Promise.withResolvers()
  const fitCount = fits.length
  const layerCount = layers.length
  state.render = () => pending.promise
  t.after(() => {
    state.render = null
    pending.resolve(new Blob(['png'], { type: 'image/png' }))
  })

  mount(detail)
  await settle()
  assert.deepEqual(fits.slice(fitCount), [detail.render_grid.bounds])
  assert.equal(fitOptions.at(-1).duration, undefined)
  assert.equal(layers.length, layerCount)

  pending.resolve(new Blob(['png'], { type: 'image/png' }))
  await settle()
  assert.deepEqual(layers.at(-1).getSource().getImageExtent(), detail.render_grid.bounds)
  assert.equal(layers.length, layerCount + 1)
  assert.equal(fits.length, fitCount + 1)
})

test('历史结果可下载已有矢量，换格式仅查询，过期后需要主动重新导出', async () => {
  const root = mount({ ...detail, result_id: 'history-vector', model_available: false, render_status: 'MISSING' })
  await settle()
  const button = label => nodes(root).find(node => node.tag === 'button' && textOf(node).trim() === label)
  const formatSelect = nodes(root).find(node => node.tag === 'select' && node['aria-label'] === '矢量格式')
  assert.deepEqual(nodes(formatSelect).filter(node => node.tag === 'option').map(node => textOf(node).trim()), ['GeoPackage', 'Shapefile ZIP'])
  assert.ok(button('下载矢量'))
  assert.match(textOf(root), /500 B.*到期/)
  assert.doesNotMatch(textOf(root), /文件已生成|保留 24 小时/)
  button('下载矢量').onClick()
  await settle()

  formatSelect.onChange({ target: { value: 'shp' } })
  await settle()
  assert.ok(button('重新导出'))
  assert.match(textOf(root), /已到期/)
  assert.deepEqual(vectorCalls, [
    ['query', { source: 'identification', result_id: 'history-vector', format: 'gpkg' }],
    ['download', 10],
    ['query', { source: 'identification', result_id: 'history-vector', format: 'shp' }],
  ])

  button('重新导出').onClick()
  await settle()
  assert.deepEqual(vectorCalls.at(-1), ['submit', { source: 'identification', result_id: 'history-vector', format: 'shp' }])
  assert.match(textOf(root), /排队中/)
  assert.equal(textOf(root).match(/消息与任务中心/g)?.length, 1)
  assert.doesNotMatch(textOf(root), /保留 24 小时/)
})

test('无导出时提示保留时长，来源不可查看时不提供无效操作', async () => {
  const empty = mount({ ...detail, result_id: 'awaiting-export' })
  const deleted = mount({ ...detail, result_id: 'source-deleted' })
  await settle()
  assert.match(textOf(empty), /导出矢量.*保留 24 小时/)
  const group = nodes(deleted).find(node => node.class === 'vector-export')
  assert.match(textOf(group), /来源结果已不可查看/)
  assert.ok(!nodes(group).some(node => node.tag === 'button'))
})

test('重新打开已缓存成品时，到了保留期限自动查询并显示重新导出', async t => {
  const host = globalThis.__historyRenderTest
  host.cachedVector = {
    id: 83, source: 'identification', result_id: 'cached-vector', format: 'gpkg', status: 'ready',
    expires_at: new Date(Date.now() + 1000).toISOString(), size_bytes: 500, reason: null,
  }
  host.cachedVectorExpired = false
  t.after(() => { delete host.cachedVector; delete host.cachedVectorExpired })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const root = mount({ ...detail, result_id: 'cached-vector' })
  await settle()
  assert.match(textOf(root), /下载矢量/)
  host.cachedVectorExpired = true
  t.mock.timers.tick(1000)
  await settle()
  assert.match(textOf(root), /重新导出.*已到期/)
})

test('投影不可用时显示中文原因且不请求 PNG', async () => {
  const count = calls.length
  const message = '分类图坐标系或范围无法转换为地图坐标，请检查空间网格信息'
  const root = mount({ ...detail, render_grid: null, render_error: message })
  await settle()
  assert.equal(calls.length, count)
  assert.ok(textOf(root).includes(message))
})

test('原模型清空后提示不可重新执行，但继续读取已保存分类图', async () => {
  const previous = calls.length
  const root = mount({ ...detail, model_available: false })
  await settle()
  assert.ok(textOf(root).includes('原模型不可用'))
  assert.ok(textOf(root).includes('不能重新执行'))
  assert.equal(calls.length, previous + 1)
})

test('普通用户历史展示计算时生产版本，无内部哈希也可读取分类图', async () => {
  const previous = calls.length
  const root = mount({ ...detail, source: { image: { id: 1, name: '原影像' },
    model: { id: 11, name: '历史模型', version_id: 12, version: '1.2.3' } } })
  await settle()
  assert.ok(textOf(root).includes('当时使用的版本'))
  assert.ok(textOf(root).includes('1.2.3'))
  assert.ok(!textOf(root).includes('模型权重版本'))
  assert.equal(calls.length, previous + 1)
})

test('管理员历史默认展示使用的版本，并把原镜像、代码和权重留在技术详情中', async () => {
  const root = mount({ ...detail, weight_content_sha256: 'weight-sha256', source: {
    image: { id: 1, name: '原影像' }, model: { id: 11, name: '历史模型', version_id: 12, version: '1.2.3',
      image_digest: 'sha256:original-image', code_config_sha256: 'original-code-config' },
  } })
  await settle()
  assert.match(textOf(root), /当时使用的版本\s*1\.2\.3/)
  const disclosure = nodes(root).find(node => node.tag === 'details' && textOf(node).includes('技术详情'))
  assert.ok(disclosure)
  assert.ok(!disclosure.open)
  for (const text of ['镜像摘要', 'sha256:original-image', '代码／配置哈希', 'original-code-config', '模型权重版本', 'weight-sha256']) {
    assert.ok(textOf(disclosure).includes(text), text)
  }
  const identity = nodes(root).find(node => node.tag === 'details' && textOf(node).includes('结果识别码'))
  assert.ok(!identity.open)
  assert.ok(textOf(identity).includes(detail.identity_sha256))
})


test('缺失原始网格字段时仍能查看详情和投影错误原因', async () => {
  const message = '分类图坐标系或范围无法转换为地图坐标，请检查空间网格信息'
  const root = mount({ ...detail, grid: { ...detail.grid, crs: null, bounds: null, resolution: null, width: null, height: null }, render_grid: null, render_error: message })
  await settle()
  assert.ok(textOf(root).includes(message))
  assert.ok(textOf(root).includes('未记录'))
})


test('坐标系显示简短名称，原始定义放在默认折叠的详情中', async () => {
  const definition = 'PROJCS["CGCS2000 / 3-degree Gauss-Kruger zone 40",AUTHORITY["EPSG","4528"]]'
  const root = mount({ ...detail, grid: { ...detail.grid, crs: definition } })
  await settle()
  const nodes = []
  function walk(node) { nodes.push(node); (node.children || []).forEach(walk) }
  walk(root)
  const disclosure = nodes.find(node => node.tag === 'details' && textOf(node).includes('查看完整定义'))
  assert.ok(disclosure, '完整定义应放入原生 details')
  assert.ok(!disclosure.open, '默认折叠')
  assert.ok(textOf(disclosure).includes('查看完整定义'))
  assert.ok(textOf(disclosure).includes(definition))
  assert.ok(nodes.some(node => node.tag === 'dd' && node.text === detail.crs_label))
})
