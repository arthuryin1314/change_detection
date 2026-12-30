/* eslint vue/one-component-per-file: "off" -- The test mounts the page inside a local KeepAlive and UI adapters. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createPinia } from 'pinia'
import { createRenderer, defineComponent, h, KeepAlive, nextTick, shallowRef } from 'vue'
import View from 'ol/View.js'
import { createTestRouter } from '../support/router.mjs'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'

globalThis.window = { location: { origin: 'http://localhost' } }
const maps = []
const selectors = []
const editedImages = new Map()
const detailRequests = []
const warnings = []
globalThis.__compareResetTest = { maps, selectors, editedImages, detailRequests, warnings }
const server = await createTestServer({
  ssr: { noExternal: ['element-plus'] },
  server: { hmr: false },
  plugins: [{
    name: 'compare-reset-components', enforce: 'pre',
    resolveId(id) { if (id === 'element-plus') return '\0reset-message' },
    load(id) {
      if (id === '\0reset-message') return `export const ElMessage = {
        error(message) { throw new Error(message) },
        warning(message) { globalThis.__compareResetTest.warnings.push(message) },
      }`
      if (id.endsWith('/utils/http/request.ts')) return `export default {
        get: async url => {
          globalThis.__compareResetTest.detailRequests.push(url)
          return globalThis.__compareResetTest.editedImages.get(url)
        },
        put: async url => globalThis.__compareResetTest.editedImages.get(url),
      }`
      if (id.endsWith('/BaseOlMap.vue')) return `import { defineComponent, h, onMounted } from 'vue';
        export default defineComponent({ emits: ['ready', 'destroyed'], setup(_, { emit }) {
          const map = globalThis.__compareResetTest.maps.shift();
          onMounted(() => emit('ready', map)); return () => h('div');
        } })`
      if (id.endsWith('/ImageSelectionTable.vue')) return `import { defineComponent, h } from 'vue';
        export default defineComponent({ emits: ['select'], setup(_, { emit }) {
          globalThis.__compareResetTest.selectors.push(image => emit('select', image));
          return () => h('div');
        } })`
      if (id.endsWith('.vue')) return compileTestComponent(id, 'compare-reset')
    },
  }],
})
const { default: Page } = await server.ssrLoadModule('/src/views/compare/index.vue')
const { useImageCatalogStore } = await server.ssrLoadModule('/src/stores/imageCatalog.ts')
const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
const { updateImage } = await server.ssrLoadModule('/src/api/image/catalog.ts')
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
function mapFixture() {
  const view = new View({ center: [0, 0], zoom: 4 })
  const fits = []
  const layers = new Set()
  view.fit = (extent, options) => fits.push(options.callback)
  return {
    view, fits, layers, getView: () => view, updateSize() {},
    addLayer: layer => layers.add(layer), removeLayer: layer => layers.delete(layer),
  }
}
function descendants(node, predicate, seen = new Set()) {
  if (seen.has(node)) throw new Error("cyclic host tree")
  seen.add(node)
  const matches = predicate(node) ? [node] : []
  for (const child of node.children || []) matches.push(...descendants(child, predicate, seen))
  return matches
}
async function mount({ cached = false } = {}) {
  const left = mapFixture(), right = mapFixture()
  maps.push(left, right)
  selectors.length = 0
  detailRequests.length = 0
  warnings.length = 0
  const root = { children: [] }
  const visible = shallowRef(true)
  const app = renderer.createApp(cached ? defineComponent({
    setup: () => () => h(KeepAlive, null, { default: () => visible.value ? h(Page) : null }),
  }) : Page)
  const pinia = createPinia()
  app.use(pinia)
  if (cached) useUsersStore(pinia).startSession({ token: 'token', userInfo: { id: 1, username: '测试用户' } }, 0)
  app.use(createTestRouter([{ path: '/database', component: { render: () => null } }]))
  for (const name of ['el-button', 'el-switch', 'el-radio-group', 'el-radio', 'el-divider']) {
    app.component(name, defineComponent({ setup(_, { attrs, slots }) {
      return () => h(name, attrs, slots.default ? slots.default() : [])
    } }))
  }
  app.mount(root)
  await nextTick()
  const tools = descendants(root, node => node.class === 'tool-button')
  return {
    app, root, left, right, pinia, visible,
    resetLeft: () => tools[2].onClick(), resetRight: () => tools[5].onClick(),
  }
}
const image = { id: 1, image_name: '影像一', bbox: [100, 30, 102, 31], layer_name: 'river', wms_url: 'http://localhost/geoserver/wms' }

function selectionLabels(root) {
  return descendants(root, node => node.class === 'selection-help' && node.role !== 'status')
    .map(node => node.text.trim())
}

const selectionNames = root => selectionLabels(root).map(label => label.split(' · ')[0])

function finishFit(map, center, zoom) {
  map.view.setCenter(center)
  map.view.setZoom(zoom)
  map.fits.at(-1)(true)
}
test.after(() => { delete globalThis.__compareResetTest; return server.close() })

test('对比页实际复位按钮在移动缩放后回到选中影像定位视角', async () => {
  const context = await mount()
  try {
    selectors[0](image)
    finishFit(context.left, [100, 200], 8)
    context.left.view.setCenter([300, 400])
    context.left.view.setZoom(12)
    await nextTick()
    context.resetLeft()
    assert.deepEqual(context.left.view.getCenter(), [100, 200])
    assert.equal(context.left.view.getZoom(), 8)
    assert.deepEqual(context.right.view.getCenter(), [0, 0])
  } finally { context.app.unmount() }
})

test('影像加载时重复点击不重新加载，已加载后再次点击同一行会重新定位', async () => {
  const context = await mount()
  try {
    selectors[0](image)
    const [layer] = context.left.layers
    layer.getSource().dispatchEvent('tileloadstart')
    selectors[0](image)
    assert.deepEqual([...context.left.layers], [layer])
    assert.equal(context.left.fits.length, 1)

    layer.getSource().dispatchEvent('tileloadend')
    context.left.view.setCenter([300, 400])
    context.left.view.setZoom(12)
    selectors[0](image)
    assert.equal(context.left.fits.length, 2)
  } finally { context.app.unmount() }
})

test('点击旧的待发布影像按最新详情选择，仍在发布时保留左边原图', async t => {
  const context = await mount()
  t.after(() => { editedImages.clear(); context.app.unmount() })
  selectors[0](image)
  const [original] = context.left.layers
  const pending = { ...image, id: 2, image_name: '新影像', content_version: 'v1', map_status: 'pending', layer_name: null, wms_url: null }
  editedImages.set('/images/2', { ...pending, map_status: 'publishing' })
  selectors[0](pending)
  await setImmediate()
  assert.deepEqual([...context.left.layers], [original])
  assert.match(warnings[0], /地图.*发布/u)
  assert.deepEqual(detailRequests, ['/images/2'])

  editedImages.set('/images/2', { ...pending, map_status: 'ready', layer_name: 'new-image' })
  selectors[0](pending)
  await setImmediate()
  assert.equal(context.left.layers.size, 1)
  assert.ok(!context.left.layers.has(original))
  assert.deepEqual(selectionNames(context.root), ['新影像', '点击一行选择影像'])
  assert.deepEqual(detailRequests, ['/images/2', '/images/2'])

  const slow = Promise.withResolvers()
  editedImages.set('/images/2', slow.promise)
  selectors[0](pending)
  selectors[0](image)
  slow.resolve({ ...pending, map_status: 'ready', layer_name: 'new-image' })
  await setImmediate()
  assert.deepEqual(selectionNames(context.root), ['影像一', '点击一行选择影像'])
})

test('对比页独立更新已选影像和清除被删除的影像', async () => {
  const context = await mount()
  const catalog = useImageCatalogStore(context.pinia)
  const left = { ...image, id: 5, image_name: '左图旧名' }
  const right = { ...image, id: 2, image_name: '右图原名' }
  try {
    selectors[0](left)
    selectors[1](right)
    await nextTick()
    assert.deepEqual(selectionLabels(context.root), ['左图旧名 · 分辨率单位为米/像素', '右图原名 · 分辨率单位为米/像素'])

    editedImages.set('/images/5', { ...left, image_name: '左图新名' })
    catalog.notify(5, 'updated')
    await setImmediate()
    assert.deepEqual(selectionNames(context.root), ['左图新名', '右图原名'])

    catalog.notify(2, 'deleted')
    await nextTick()
    assert.deepEqual(selectionNames(context.root), ['左图新名', '点击一行选择影像'])
  } finally {
    editedImages.clear()
    context.app.unmount()
  }
})

test('比对页按内容版本保留改名后的选择，原图替换或待核实时要求重选', async () => {
  const context = await mount()
  const catalog = useImageCatalogStore(context.pinia)
  const left = { ...image, id: 5, image_name: '左图原名', content_version: 'left-v1' }
  const right = { ...image, id: 2, image_name: '右图', content_version: 'right-v1' }
  try {
    selectors[0](left)
    selectors[1](right)
    const renamed = { ...left, image_name: '左图新名' }
    editedImages.set('/images/5', renamed)
    catalog.notify(5, 'updated')
    await setImmediate()
    assert.deepEqual(selectionNames(context.root), ['左图新名', '右图'])
    assert.deepEqual(warnings, [])

    const replacement = { ...renamed, content_version: 'left-v2' }
    editedImages.set('/images/5', replacement)
    catalog.notify(5, 'updated')
    await setImmediate()
    assert.deepEqual(selectionNames(context.root), ['点击一行选择影像', '右图'])
    assert.match(warnings[0], /左图新名.*原图已替换.*重新选择/u)

    selectors[0](replacement)
    editedImages.set('/images/2', { ...right, content_version: null })
    catalog.notify(2, 'updated')
    await setImmediate()
    assert.deepEqual(selectionNames(context.root), ['左图新名', '点击一行选择影像'])
    assert.match(warnings[1], /右图.*原图暂时无法核实.*重新选择/u)
  } finally {
    editedImages.clear()
    context.app.unmount()
  }
})

test('缓存的比对页保留首次核实并改名的旧图，隐藏期间换图再改名也要重选', async () => {
  const context = await mount({ cached: true })
  const left = { ...image, id: 5, image_name: '待核实左图', content_version: null }
  const right = { ...image, id: 2, image_name: '待核实右图', content_version: null }
  try {
    selectors[0](left)
    selectors[1](right)
    context.visible.value = false
    await nextTick()

    const renamed = { ...left, image_name: '核实后改名', content_version: 'first-known-v1' }
    editedImages.set('/images/5', renamed)
    await updateImage(5, new FormData())

    const replacement = { ...right, image_name: '替换后右图', content_version: 'replacement-v1' }
    editedImages.set('/images/2', replacement)
    const upload = new FormData()
    upload.set('uploadId', 'replacement-upload')
    await updateImage(2, upload)
    assert.equal(context.right.layers.size, 0, '原图更换时立即撤掉缓存页面上的旧图层')
    const renamedReplacement = { ...replacement, image_name: '替换后又改名' }
    editedImages.set('/images/2', renamedReplacement)
    await updateImage(2, new FormData())
    assert.deepEqual(detailRequests, [], '缓存页面返回前无需逐次读取详情')

    context.visible.value = true
    await setImmediate()
    assert.deepEqual(selectionNames(context.root), ['核实后改名', '点击一行选择影像'])
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /原图已替换.*重新选择/u)
    selectors[1](renamedReplacement)
    await setImmediate()
    assert.deepEqual(selectionNames(context.root), ['核实后改名', '替换后又改名'])
  } finally {
    editedImages.clear()
    context.app.unmount()
  }
})

test('退出登录时双图同步撤层，换账号重新进入后不会恢复旧选择', async t => {
  const context = await mount({ cached: true })
  t.after(() => context.app.unmount())
  selectors[0](image)
  selectors[1]({ ...image, id: 2, layer_name: 'wetlands' })
  assert.equal(context.left.layers.size, 1)
  assert.equal(context.right.layers.size, 1)
  context.visible.value = false
  await nextTick()

  const users = useUsersStore(context.pinia)
  users.endSession(users.sessionVersion)
  assert.equal(context.left.layers.size, 0)
  assert.equal(context.right.layers.size, 0)
  users.startSession({ token: 'other-token', userInfo: { id: 2, username: '乙' } }, users.sessionVersion)
  context.visible.value = true
  await nextTick()
  assert.deepEqual(selectionNames(context.root), ['点击一行选择影像', '点击一行选择影像'])
})


function clickNamedButton(root, label) {
  const button = descendants(root, node => node.tag === 'el-button').find(node =>
    descendants(node, child => typeof child.text === 'string' && child.text.includes(label)).length > 0,
  )
  assert.ok(button, label)
  button.onClick()
}

for (const sync of [false, true]) {
  test(`左右复位目标独立，右图复位遵循同步开关 ${sync}`, async () => {
    const context = await mount()
    try {
      selectors[0](image)
      finishFit(context.left, [100, 200], 8)
      selectors[1]({ ...image, id: 2 })
      finishFit(context.right, [500, 600], 9)
      descendants(context.root, node => node.tag === 'el-switch')[0]['onUpdate:modelValue'](sync)
      context.left.view.setCenter([300, 400])
      context.left.view.setZoom(12)
      context.right.view.setCenter([700, 800])
      context.right.view.setZoom(13)
      await nextTick()
      context.resetRight()
      assert.deepEqual(context.right.view.getCenter(), [500, 600])
      assert.equal(context.right.view.getZoom(), 9)
      assert.deepEqual(context.left.view.getCenter(), sync ? [500, 600] : [300, 400])
      assert.equal(context.left.view.getZoom(), sync ? 9 : 12)
    } finally { context.app.unmount() }
  })
}

test('交换左右时复位目标随影像交换', async () => {
  const context = await mount()
  try {
    selectors[0](image)
    finishFit(context.left, [100, 200], 8)
    selectors[1]({ ...image, id: 2 })
    finishFit(context.right, [500, 600], 9)
    clickNamedButton(context.root, '交换左右')
    await nextTick()
    context.resetLeft()
    context.resetRight()
    assert.deepEqual(context.left.view.getCenter(), [500, 600])
    assert.equal(context.left.view.getZoom(), 9)
    assert.deepEqual(context.right.view.getCenter(), [100, 200])
    assert.equal(context.right.view.getZoom(), 8)
  } finally { context.app.unmount() }
})

test('已刷新目录编辑的影像交换到另一侧时复用图层和定位', async () => {
  const context = await mount()
  const catalog = useImageCatalogStore(context.pinia)
  try {
    selectors[0](image)
    selectors[1]({ ...image, id: 2 })
    finishFit(context.right, [500, 600], 9)
    editedImages.set('/images/1', { ...image, image_name: '编辑后左图' })
    catalog.notify(1, 'updated')
    await setImmediate()
    assert.deepEqual(detailRequests, ['/images/1'])
    finishFit(context.left, [100, 200], 8)
    const [layer] = context.left.layers
    const fitCount = context.right.fits.length

    clickNamedButton(context.root, '交换左右')
    await setImmediate()

    assert.deepEqual(detailRequests, ['/images/1'])
    assert.equal(context.right.layers.size, 1)
    assert.equal([...context.right.layers][0], layer)
    assert.equal(context.right.fits.length, fitCount)
    context.resetRight()
    assert.deepEqual(context.right.view.getCenter(), [100, 200])
    assert.equal(context.right.view.getZoom(), 8)
  } finally {
    editedImages.clear()
    context.app.unmount()
  }
})

test('目录编辑的详情未返回时交换，更新跟随影像且只读取一次', async () => {
  const context = await mount()
  const catalog = useImageCatalogStore(context.pinia)
  const pending = Promise.withResolvers()
  try {
    selectors[0](image)
    selectors[1]({ ...image, id: 2, image_name: '右图' })
    editedImages.set('/images/1', pending.promise)
    catalog.notify(1, 'updated')
    await setImmediate()
    assert.deepEqual(detailRequests, ['/images/1'])

    clickNamedButton(context.root, '交换左右')
    await nextTick()
    assert.deepEqual(selectionNames(context.root), ['右图', '影像一'])
    pending.resolve({ ...image, image_name: '编辑后左图' })
    await setImmediate()

    assert.deepEqual(selectionNames(context.root), ['右图', '编辑后左图'])
    assert.deepEqual(detailRequests, ['/images/1'])
    assert.equal(context.left.fits.length, 1)
    assert.equal(context.right.fits.length, 2)
  } finally {
    editedImages.clear()
    context.app.unmount()
  }
})

test('换图后使用新定位目标并忽略旧定位回调', async () => {
  const context = await mount()
  try {
    selectors[0](image)
    const oldCallback = context.left.fits.at(-1)
    selectors[0]({ ...image, id: 2 })
    finishFit(context.left, [500, 600], 9)
    context.left.view.setCenter([700, 800])
    context.left.view.setZoom(13)
    oldCallback(true)
    await nextTick()
    context.resetLeft()
    assert.deepEqual(context.left.view.getCenter(), [500, 600])
    assert.equal(context.left.view.getZoom(), 9)
  } finally { context.app.unmount() }
})

test('顶部重置对比清空影像后，地图复位回到默认视角', async () => {
  const context = await mount()
  try {
    selectors[0](image)
    finishFit(context.left, [100, 200], 8)
    selectors[1]({ ...image, id: 2, image_name: '影像二' })
    await nextTick()
    assert.deepEqual(selectionNames(context.root), ['影像一', '影像二'])
    clickNamedButton(context.root, '重置对比')
    const center = [...context.left.view.getCenter()]
    const zoom = context.left.view.getZoom()
    context.left.view.setCenter([300, 400])
    context.left.view.setZoom(12)
    await nextTick()
    assert.deepEqual(selectionNames(context.root), ['点击一行选择影像', '点击一行选择影像'])
    context.resetLeft()
    assert.deepEqual(context.left.view.getCenter(), center)
    assert.equal(context.left.view.getZoom(), zoom)
  } finally { context.app.unmount() }
})
