/* eslint vue/one-component-per-file: "off" -- Component integration test with local UI stubs. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import axios from 'axios'
import { createPinia } from 'pinia'
import { createRenderer, defineComponent, h, nextTick, shallowRef } from 'vue'
import Observable from 'ol/Observable.js'
import View from 'ol/View.js'
import { get as getProjection } from 'ol/proj.js'
import TileState from 'ol/TileState.js'
import { compileTestComponent, createTestServer, sourceRoot } from '../support/vite.mjs'

globalThis.window = { location: { origin: 'http://localhost' } }
const runtime = { map: null, dialog: null }
const originalAdapter = axios.defaults.adapter
let mapAdapter = () => assert.fail('本测试未启动地图请求')
axios.defaults.adapter = config => mapAdapter(config)
globalThis.__previewTest = runtime
const mapBoundary = '\0preview-test:openlayers'
const server = await createTestServer({
  server: { hmr: false },
  resolve: {
    alias: [
      { find: /^@\/utils\/map\/openlayers$/, replacement: mapBoundary },
      { find: '@', replacement: sourceRoot },
    ],
  },
  plugins: [{
    name: 'preview-component-test',
    enforce: 'pre',
    resolveId(id) {
      if (id === mapBoundary) return id
      if (id === '@/router' || id.replaceAll('\\', '/').endsWith('/src/router')) return '\0preview-test:router'
    },
    load(id) {
      if (id === '\0preview-test:router') return 'export default { replace: async () => {} }'
      if (id === mapBoundary) return `
        export { DEFAULT_CENTER, DEFAULT_ZOOM, fitMapToBbox, fitViewToBbox, projectImageBbox } from '/src/utils/map/openlayers.ts'
        export function createOpenLayersMap(_target, { center, zoom }) {
          const { map } = globalThis.__previewTest
          map.view.setCenter(center)
          map.view.setZoom(zoom)
          return map
        }
      `
      if (id.endsWith('.vue')) return compileTestComponent(id, 'preview-test')
    },
  }],
})
const { default: Preview } = await server.ssrLoadModule('/src/components/image/ImagePreviewDialog.vue')
const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
const { useImageCatalogStore } = await server.ssrLoadModule('/src/stores/imageCatalog.ts')
const renderer = createRenderer({
  createElement: tag => ({ tag, children: [], style: {} }),
  createText: text => ({ text }), createComment: text => ({ text }),
  setText: (node, text) => { node.text = text },
  setElementText: (node, text) => { node.text = text },
  parentNode: node => node.parent, nextSibling: node => node.parent.children[node.parent.children.indexOf(node) + 1] || null,
  patchProp: (node, key, previous, value) => { node[key] = value },
  insert(node, parent, anchor = null) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = parent
    const index = anchor === null ? parent.children.length : parent.children.indexOf(anchor)
    parent.children.splice(index, 0, node)
  },
  remove(node) { node.parent.children.splice(node.parent.children.indexOf(node), 1) },
})

const image = { id: 1, image_name: '南通河道', resolution: 5, bbox: [120.965508,32.001416,121.191854,32.207536], layer_name: 'river', wms_url: 'http://localhost/geoserver/wms' }
function mapFixture() {
  const view = new View({ center: [0, 0], zoom: 16 })
  view.setViewportSize([0, 0])
  const fit = view.fit.bind(view)
  const fits = []
  const events = []
  view.fit = (extent, options) => {
    events.push('fit')
    fits.push(options.callback)
    fit(extent, { ...options, duration: undefined, callback: undefined })
  }
  const layers = new Set()
  return Object.assign(new Observable(), { view, fits, events, layers, getView: () => view,
    getSize: () => [768, 400],
    addLayer(layer) { layers.add(layer) }, removeLayer(layer) { layers.delete(layer) },
    updateSize() { events.push('resize'); view.setViewportSize([768, 400]) },
    setTarget() {},
  })
}
function nodes(node) {
  return [node, ...(node.children || []).flatMap(nodes)]
}
async function mount() {
  const map = mapFixture()
  runtime.map = map
  const selected = shallowRef(image)
  const visible = shallowRef(true)
  const root = { children: [] }
  const app = renderer.createApp(defineComponent({ setup() {
    return () => h(Preview, { modelValue: visible.value, image: selected.value,
      'onUpdate:modelValue': value => { visible.value = value },
    })
  } }))
  const pinia = createPinia()
  app.use(pinia)
  app.component('ElDialog', defineComponent({ props: { modelValue: Boolean }, emits: ['opened', 'close', 'update:modelValue'], setup(props, { emit, slots }) {
    runtime.dialog = event => emit(event)
    return () => h('div', props.modelValue ? [slots.default?.(), slots.footer?.()] : [])
  } }))
  app.component('ElButton', defineComponent({ setup(_, { attrs, slots }) { return () => h('button', attrs, slots.default?.()) } }))
  app.component('ElAlert', defineComponent({ props: { title: { type: String, required: true } }, setup(props) { return () => h('div', props.title) } }))
  app.directive('loading', {})
  app.mount(root)
  await nextTick()
  return { map, selected, visible, app, root, pinia, reset() { nodes(root).filter(n => n.tag === 'button')[2].onClick() } }
}

function movePreview(map, { center, zoom }) {
  map.view.setCenter(center)
  map.view.setZoom(zoom)
  map.dispatchEvent('moveend')
}

async function reopenPreview(context, image) {
  runtime.dialog('close')
  context.visible.value = false
  await nextTick()
  context.map = mapFixture()
  runtime.map = context.map
  context.selected.value = image
  context.visible.value = true
  await nextTick()
}

test.after(() => {
  delete globalThis.__previewTest
  axios.defaults.adapter = originalAdapter
  return server.close()
})
test('预览等待弹窗展开更新尺寸后定位到完整影像，复位使用定位结果', async () => {
  const context = await mount()
  try {
    assert.equal(context.map.fits.length, 0, '隐藏尺寸阶段不能定位')
    runtime.dialog('opened')
    assert.deepEqual(context.map.events, ['resize', 'fit'])
    assert.ok(context.map.view.getZoom() > 10 && context.map.view.getZoom() < 12)
    context.map.fits[0](true)
    const center = [...context.map.view.getCenter()], zoom = context.map.view.getZoom()
    await nextTick()
    context.map.view.setZoom(16)
    context.reset()
    assert.deepEqual(context.map.view.getCenter(), center)
    assert.equal(context.map.view.getZoom(), zoom)
  } finally { context.app.unmount() }
})

test('T03 相同影像异步到达时恢复视角，复位适配全图，换影像仍自动定位', async t => {
  const saved = { center: [13200000, 3700000], zoom: 14 }
  const context = await mount()
  t.after(() => context.app.unmount())
  runtime.dialog('opened')
  movePreview(context.map, saved)
  await reopenPreview(context, null)
  context.map.dispatchEvent('moveend')
  runtime.dialog('opened')
  context.selected.value = image
  await nextTick()
  assert.deepEqual(context.map.view.getCenter(), saved.center)
  assert.equal(context.map.view.getZoom(), saved.zoom)
  assert.equal(context.map.fits.length, 0)

  context.reset()
  assert.equal(context.map.fits.length, 0)
  assert.ok(context.map.view.getZoom() < 12)

  context.selected.value = { ...image, id: 2, bbox: [100, 30, 102, 31] }
  await nextTick()
  assert.equal(context.map.fits.length, 1)
})

test('T03 影像文件替换后即使 ID 不变，也按新范围定位', async t => {
  const context = await mount()
  t.after(() => context.app.unmount())
  runtime.dialog('opened')
  movePreview(context.map, { center: [13200000, 3700000], zoom: 14 })
  await reopenPreview(context, { ...image, bbox: [100, 25, 102, 26] })
  runtime.dialog('opened')
  assert.equal(context.map.fits.length, 1)
  assert.ok(context.map.view.getCenter()[0] < 12000000)
})


for (const action of ['switch', 'reopen']) {
  test(`预览 ${action} 后旧定位回调不能覆盖新的复位视角`, async () => {
    const context = await mount()
    try {
      runtime.dialog('opened')
      const staleCallback = context.map.fits[0]
      const staleView = context.map.view
      if (action === 'switch') {
        context.selected.value = { ...image, id: 2, bbox: [100, 30, 102, 31] }
      } else {
        await reopenPreview(context, image)
      }
      await nextTick()
      if (action === 'reopen') {
        assert.equal(context.map.fits.length, 0)
        runtime.dialog('opened')
      }
      context.map.fits.at(-1)(true)
      const expected = context.map.view.getZoom()
      context.map.view.setZoom(16)
      staleView.setZoom(16)
      staleCallback(true)
      await nextTick()
      context.reset()
      assert.equal(context.map.view.getZoom(), expected)
    } finally { context.app.unmount() }
  })
}


for (const action of ['interrupted', 'closed']) {
  test(`定位 ${action} 时不能更新复位目标`, async () => {
    const context = await mount()
    try {
      runtime.dialog('opened')
      context.map.fits[0](true)
      const expected = context.map.view.getZoom()
      runtime.dialog('opened')
      context.map.view.setZoom(16)
      if (action === 'closed') runtime.dialog('close')
      context.map.fits.at(-1)(action === 'closed')
      await nextTick()
      context.reset()
      assert.equal(context.map.view.getZoom(), expected)
    } finally { context.app.unmount() }
  })
}

test('弹窗展开后才取得影像时仍按完整范围定位', async () => {
  const context = await mount()
  try {
    context.selected.value = null
    await nextTick()
    runtime.dialog('opened')
    assert.equal(context.map.fits.length, 0)
    context.selected.value = image
    await nextTick()
    assert.deepEqual(context.map.events, ['resize', 'fit'])
    assert.ok(context.map.view.getZoom() < 12)
  } finally { context.app.unmount() }
})

test('切换到仍在加载的来源时移除原影像图层，仅显示新来源', async () => {
  const context = await mount()
  try {
    runtime.dialog('opened')
    const [previous] = context.map.layers
    assert.ok(previous)
    context.selected.value = null
    await nextTick()
    assert.equal(context.map.layers.size, 0)
    context.selected.value = { ...image, id: 2, layer_name: 'wetlands' }
    await nextTick()
    const [layer] = context.map.layers
    assert.equal(context.map.layers.size, 1)
    assert.notEqual(layer, previous)
  } finally { context.app.unmount() }
})

test('影像预览显示操作、分辨率和等待反馈，换图后旧图层不能结束新加载', async () => {
  const context = await mount()
  try {
    runtime.dialog('opened')
    const text = () => nodes(context.root).map(node => node.text ?? '').join(' ')
    assert.match(text(), /南通河道.*5 米\/像素/s)
    assert.match(text(), /拖动地图查看位置/)
    assert.doesNotMatch(text(), /正在加载影像/)
    const [oldLayer] = context.map.layers
    const oldSource = oldLayer.getSource()
    oldSource.dispatchEvent('tileloadstart')
    await nextTick()
    assert.match(text(), /正在加载影像/)
    context.selected.value = {
      ...image, id: 2, image_name: '南通湿地', layer_name: 'wetlands',
      resolution: null, resolution_x: 0.8, resolution_y: 1.2,
    }
    await nextTick()
    const [currentLayer] = context.map.layers
    currentLayer.getSource().dispatchEvent('tileloadstart')
    oldSource.dispatchEvent('tileloadend')
    await nextTick()
    assert.match(text(), /南通湿地.*0\.8 × 1\.2 米\/像素/s)
    assert.match(text(), /正在加载影像/)
    currentLayer.getSource().dispatchEvent('tileloadend')
    await nextTick()
    assert.doesNotMatch(text(), /正在加载影像/)
    const close = nodes(context.root).find(node => node.tag === 'button' && nodes(node).some(child => child.text?.trim() === '关闭预览'))
    close.onClick()
    await nextTick()
    assert.equal(context.visible.value, false)
    assert.equal(context.map.layers.size, 0)
  } finally { context.app.unmount() }
})

test('预览切换账号立即撤层并取消地图请求，旧账号的迟到响应不会成图', async t => {
  const context = await mount()
  t.after(() => context.app.unmount())
  const users = useUsersStore(context.pinia)
  users.startSession({ token: 'owner-token', userInfo: { id: 1 } }, users.sessionVersion)
  context.visible.value = false
  await nextTick()
  context.visible.value = true
  await nextTick()

  const pending = Promise.withResolvers()
  let request
  mapAdapter = config => { request = config; return pending.promise }
  const [layer] = context.map.layers
  const tile = layer.getSource().getTile(1, 1, 0, 1, getProjection('EPSG:3857'))
  tile.load()
  await setImmediate()
  assert.equal(request.url, '/images/1/map')
  assert.equal(request.headers.get('Authorization'), 'Bearer owner-token')

  users.startSession({ token: 'other-token', userInfo: { id: 2 } }, users.sessionVersion)
  assert.equal(context.visible.value, false)
  assert.equal(context.map.layers.size, 0)
  assert.equal(request.signal.aborted, true)
  pending.resolve({ data: new Blob(['delayed response']), status: 200, config: request })
  await setImmediate()
  assert.notEqual(tile.getState(), TileState.LOADED)
  assert.equal(context.map.layers.size, 0)
})

test('预览影像确认删除后立即撤层并在弹窗提示', async t => {
  const context = await mount()
  t.after(() => context.app.unmount())
  useImageCatalogStore(context.pinia).notify(image.id, 'deleted')
  assert.equal(context.map.layers.size, 0)
  await nextTick()
  assert.match(nodes(context.root).map(node => node.text).join(' '), /南通河道.*已删除.*重新选择/u)
})
