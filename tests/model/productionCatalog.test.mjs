/* eslint vue/one-component-per-file: "off" -- The test renderer supplies UI adapters. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import axios from 'axios'
import { createPinia } from 'pinia'
import { defineComponent, h, inject, KeepAlive, nextTick, provide, shallowRef } from 'vue'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'

const server = await createTestServer({
  ssr: { noExternal: ['element-plus', 'vue-router'] },
  server: { hmr: false },
  plugins: [{
    name: 'production-catalog-test', enforce: 'pre',
    resolveId(id) {
      if (id === 'element-plus' || id === 'vue-router') return `\0production-catalog:${id}`
      if (id === '@/router' || id.replaceAll('\\', '/').endsWith('/src/router')) return '\0production-catalog:router'
    },
    load(id) {
      if (id === '\0production-catalog:element-plus') return `export const ElMessage = { error() {}, warning() {}, success() {} }
        export const ElMessageBox = { confirm: async () => {} }`
      if (id === '\0production-catalog:vue-router') return `
        export const useRouter = () => ({ push() {} })
        export const useRoute = () => ({ query: {} })
      `
      if (id === '\0production-catalog:router') return 'export default { replace: async () => {} }'
      if (id.endsWith('/BaseOlMap.vue')) return `import { defineComponent, h, onMounted } from 'vue';
        export default defineComponent({ emits: ['ready'], setup(_, { emit }) {
          onMounted(() => emit('ready', { addLayer() {}, removeLayer() {},
            getView: () => ({ fit() {}, getProjection: () => 'EPSG:3857' }),
          }));
          return () => h('map-adapter')
        } })`
      if (id.endsWith('/ImageSelectionTable.vue')) return `import { h } from 'vue';
        export default { render() { return h('image-selection', this.$attrs) } }`
      if (['/ChangeReportPreview.vue', '/ChangeResultVisualization.vue'].some(name => id.endsWith(name))) {
        return 'export default { render() { return null } }'
      }
      if (id.endsWith('.vue')) return compileTestComponent(id, 'production-catalog-test')
    },
  }],
})

let respond
const originalAdapter = axios.defaults.adapter
axios.defaults.adapter = async config => {
  const data = await respond(config)
  return { status: 200, headers: {}, config, data: config.responseType === 'blob' ? data : { code: 200, message: '请求成功', data } }
}
const { default: Identification } = await server.ssrLoadModule('/src/views/identification/detection/index.vue')
const { default: Classification } = await server.ssrLoadModule('/src/views/change/classification/index.vue')
const { default: Binary } = await server.ssrLoadModule('/src/views/change/binary/index.vue')
const { default: ModelVersions } = await server.ssrLoadModule('/src/views/model/components/ModelVersionsDialog.vue')
const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
test.after(async () => {
  axios.defaults.adapter = originalAdapter
  await server.close()
})

const user = { id: 7, username: '测试用户', telNum: '13800000001', is_admin: true, phone_verified: true }
const version = { id: 20, version: 'v1', status: 'AVAILABLE', framework: 'PyTorch', input_description: 'RGB',
  input_bands: [1, 2, 3], resource_requirements: { cpu_cores: 1, memory_mb: 1024, gpu_count: 0 } }
const landModel = {
  id: 10, model_name: '地物模型', model_type: 'land-cover', description: null, tags: [],
  production_version_id: version.id, version, availability: 'AVAILABLE', business_capabilities: ['land-cover'], updated_at: '2026-12-18',
}
const emptyImages = { items: [], total: 0, page: 1, pageSize: 100, totalPages: 0 }
function catalog(items) { return { items, total: items.length, page: 1, pageSize: 100, can_manage: true } }
function nodes(node) { return [node, ...(node.children || []).flatMap(nodes)] }
function textOf(node) { return (node.text || '') + (node.children || []).map(textOf).join('') }
function button(root, label) {
  return nodes(root).find(node => node.tag === 'el-button' && textOf(node).trim() === label)
}
function selector(root, placeholder) {
  return nodes(root).find(node => node.tag === 'el-select' && node.placeholder === placeholder)
}
function models(root, placeholder = '请选择模型') {
  return nodes(selector(root, placeholder)).filter(node => node.tag === 'el-option').map(node => [node.value, node.label])
}
async function flush() { await setImmediate(); await nextTick() }

function mount(t, render) {
  const root = { children: [] }
  const pinia = createPinia()
  const app = renderer.createApp({ render })
  app.use(pinia)
  const users = useUsersStore(pinia)
  users.startSession({ token: 'first-token', userInfo: user }, users.sessionVersion)
  for (const name of ['el-card', 'el-button', 'el-select', 'el-option', 'el-tag', 'el-checkbox', 'el-checkbox-group', 'el-slider', 'el-dialog', 'el-empty']) {
    app.component(name, defineComponent({ setup(_, { attrs, slots }) {
      return () => h(name, attrs, [slots.header?.(), slots.default?.(), slots.footer?.()])
    } }))
  }
  app.component('ElTable', defineComponent({ props: { data: { type: Array, required: true } }, setup(props, { slots }) {
    provide('tableRows', () => props.data)
    return () => h('el-table', slots.default())
  } }))
  app.component('ElTableColumn', defineComponent({ setup(_, { slots }) {
    const rows = inject('tableRows')
    return () => h('el-table-column', rows().map(row => h('cell', slots.default?.({ row }))))
  } }))
  app.directive('loading', {})
  app.mount(root)
  t.after(() => app.unmount())
  return { root, users }
}

test('T04-06 地物识别和分类对比并发打开时共用同一个可调用目录请求', async t => {
  const response = Promise.withResolvers()
  const queries = []
  respond = ({ url, params }) => {
    if (url === '/images') return emptyImages
    assert.equal(url, '/models/list')
    queries.push(params)
    return response.promise
  }
  const { root } = mount(t, () => h('div', [h('section', [h(Identification)]), h('section', [h(Classification)])]))
  await flush()
  response.resolve(catalog([landModel]))
  await flush()
  const [identification, classification] = root.children[0].children
  assert.deepEqual(models(identification), [[10, '地物模型 · v1']])
  assert.deepEqual(models(classification), [[10, '地物模型 · v1']])
  assert.deepEqual(queries, [{ page: 1, pageSize: 100, modelType: 'land-cover', business: 'land-cover' }])
})

test('T04-06 二值检测只展示有对应业务能力的可用生产版本', async t => {
  const binary = { ...landModel, id: 11, model_name: '二值模型', model_type: 'change-detection', business_capabilities: ['binary-change'] }
  const queries = []
  respond = ({ url, params }) => {
    if (url === '/images') return emptyImages
    assert.equal(url, '/models/list')
    queries.push(params.business)
    if (params.business === 'land-cover') return catalog([landModel])
    return catalog([
      landModel,
      { ...binary, id: 12, business_capabilities: [] },
      { ...binary, id: 13, production_version_id: null },
      { ...binary, id: 14, version: { ...version, status: 'OFFLINE' } },
      binary,
    ])
  }
  const { root } = mount(t, () => h('div', [h('section', [h(Identification)]), h('section', [h(Binary)])]))
  await flush()
  const [identification, binaryPage] = root.children[0].children
  assert.deepEqual(models(identification), [[10, '地物模型 · v1']])
  assert.deepEqual(models(binaryPage, '请选择检测模型'), [[11, '二值模型 · v1']])
  assert.deepEqual(queries.sort(), ['binary-change', 'land-cover'])
})

test('员工三个业务入口只可选用当前可用版本，选择后展示输入条件', async t => {
  const publicVersion = { ...version }
  delete publicVersion.framework
  const land = { ...landModel, version: { ...publicVersion, input_description: '单期四波段影像', input_bands: [1, 2, 3, 4] } }
  const binary = {
    ...land, id: 11, model_name: '二值模型', model_type: 'change-detection', business_capabilities: ['binary-change'],
    version: { ...publicVersion, version: 'v2', input_description: '两期 RGB 影像' },
  }
  respond = ({ url, params }) => {
    if (url === '/images') return emptyImages
    assert.equal(url, '/models/list')
    const model = params.business === 'binary-change' ? binary : land
    return { ...catalog([model, { ...model, id: 13, availability: 'UNAVAILABLE' }]), can_manage: false }
  }
  const { root } = mount(t, () => h('div', [h('section', [h(Identification)]), h('section', [h(Classification)]), h('section', [h(Binary)])]))
  await flush()
  const [identification, classification, binaryPage] = root.children[0].children
  assert.deepEqual(models(identification), [[10, '地物模型 · v1']])
  assert.deepEqual(models(classification), [[10, '地物模型 · v1']])
  assert.deepEqual(models(binaryPage, '请选择检测模型'), [[11, '二值模型 · v2']])
  selector(identification, '请选择模型').onChange(10)
  selector(classification, '请选择模型')['onUpdate:modelValue'](10)
  selector(binaryPage, '请选择检测模型')['onUpdate:modelValue'](11)
  await flush()
  assert.match(textOf(identification), /单期四波段影像.*所需波段 1、2、3、4/)
  assert.match(textOf(classification), /单期四波段影像.*所需波段 1、2、3、4/)
  assert.match(textOf(binaryPage), /两期 RGB 影像.*所需波段 1、2、3/)
})

test('T04-06 两个地物页面共用完整分页，分类对比返回后仍选中第二页的逻辑模型', async t => {
  const active = shallowRef(true)
  const pageReads = []
  const records = [
    ...Array.from({ length: 101 }, (_, index) => ({ ...landModel, id: index + 100 })),
    { ...landModel, id: 201, model_name: 'LCD-Net', model_type: 'change-detection', business_capabilities: [] },
    { ...landModel, id: 202, model_type: 'change-detection' },
    { ...landModel, id: 203, business_capabilities: [] },
  ]
  respond = ({ url, params }) => {
    if (url === '/images') return emptyImages
    assert.equal(url, '/models/list')
    const { page, pageSize } = params
    pageReads.push(page)
    return { ...catalog(records.slice((page - 1) * pageSize, page * pageSize)), total: records.length, page }
  }
  const { root } = mount(t, () => h('div', [
    h('section', [h(Identification)]),
    h('section', [h(KeepAlive, null, { default: () => active.value ? h(Classification) : null })]),
  ]))
  const [identification, classification] = root.children[0].children
  await flush()
  assert.equal(models(identification).length, 101)
  assert.deepEqual(models(identification), models(classification))
  assert.deepEqual(models(classification).at(-1), [200, '地物模型 · v1'])
  selector(identification, '请选择模型').onChange(200)
  selector(classification, '请选择模型')['onUpdate:modelValue'](200)
  await flush()
  assert.equal(selector(identification, '请选择模型')['model-value'], 200)
  assert.equal(selector(classification, '请选择模型').modelValue, 200)
  assert.deepEqual(pageReads, [1, 2])

  active.value = false
  await flush()
  active.value = true
  await flush()
  assert.deepEqual(pageReads, [1, 2, 1, 2])
  assert.equal(selector(classification, '请选择模型').modelValue, 200)
})

test('地物识别先选模型后仍展示迟到的影像目录', async t => {
  const images = Promise.withResolvers()
  respond = ({ url }) => url === '/images' ? images.promise : catalog([landModel])
  const { root } = mount(t, () => h(Identification))
  await flush()
  selector(root, '请选择模型').onChange(10)
  images.resolve({ ...emptyImages, total: 1, totalPages: 1, items: [{ id: 1, image_name: '第一期影像' }] })
  await flush()
  assert.deepEqual(models(root, '请选择影像'), [[1, '第一期影像']])
  assert.equal(selector(root, '请选择模型')['model-value'], 10)
})

test('T04-07 其他客户端切换生产版本后，缓存页面重新激活时拒绝应用上次激活的迟到目录', async t => {
  const active = shallowRef(true)
  const oldRequest = Promise.withResolvers()
  const nextVersion = { ...version, id: 21, version: 'v2' }
  let reads = 0
  respond = ({ url }) => {
    if (url === '/images') return emptyImages
    assert.equal(url, '/models/list')
    reads++
    if (reads === 1) return catalog([landModel])
    if (reads === 2) return oldRequest.promise
    return catalog([{ ...landModel, production_version_id: nextVersion.id, version: nextVersion }])
  }
  const { root } = mount(t, () => h(KeepAlive, null, { default: () => active.value ? h(Identification) : null }))
  await flush()
  selector(root, '请选择模型').onChange(10)
  assert.deepEqual(models(root), [[10, '地物模型 · v1']])

  active.value = false
  await flush()
  active.value = true
  await flush()
  assert.equal(reads, 2)
  active.value = false
  await flush()
  active.value = true
  await flush()
  assert.equal(reads, 3)
  assert.deepEqual(models(root), [[10, '地物模型 · v2']])
  assert.equal(selector(root, '请选择模型')['model-value'], 10)

  oldRequest.resolve(catalog([landModel]))
  await flush()
  assert.deepEqual(models(root), [[10, '地物模型 · v2']])
})

test('管理员启用、切换、停用和恢复后，业务页读取对应的当前版本', async t => {
  const active = shallowRef(true)
  const versions = [version, { ...version, id: 21, version: 'v2' }]
  const mutations = []
  const reads = []
  let production = null
  respond = ({ url, method, params }) => {
    if (url === '/images') return emptyImages
    if (url === '/models/list') {
      reads.push(params.business)
      return catalog(production === null ? [] : [{
        ...landModel, version: versions.find(record => record.id === production), production_version_id: production,
      }])
    }
    if (url === '/models/10/versions') return { production_version_id: production, items: versions.map(record => ({
      ...record, validation_status: 'PASSED',
      usage_status: record.status === 'OFFLINE' ? 'OFFLINE' : record.id === production ? 'CURRENT' : 'INACTIVE',
      allowed_actions: record.status === 'OFFLINE' ? ['restore'] : record.id === production ? ['offline'] : ['set_current', 'offline'],
    })) }
    if (url.endsWith('/diagnostics')) return {
      version_id: 20, version: 'v1', status: 'AVAILABLE', image_digest: 'test-image', identity: {}, attempts: [],
    }
    assert.equal(method, 'post')
    const [, id, action] = /^\/models\/10\/versions\/(\d+)\/(production|offline|restore)$/.exec(url)
    mutations.push([Number(id), action])
    production = action === 'offline' ? null : Number(id)
    if (action === 'offline') versions.find(record => record.id === Number(id)).status = 'OFFLINE'
    if (action === 'restore') versions.find(record => record.id === Number(id)).status = 'AVAILABLE'
    return { production_version_id: production }
  }
  const { root } = mount(t, () => h('div', [
    active.value ? h(Identification) : null,
    h(ModelVersions, { modelId: 10, modelName: '地物模型', canManage: true }),
  ]))
  await flush()
  assert.deepEqual(models(root), [])

  async function change(versionLabel, action, currentOptions) {
    const priorReads = reads.length
    const actions = nodes(root).filter(node => node.tag === 'el-button' && textOf(node).trim() === action)
    const target = versionLabel === 'v1' ? actions[0] : actions.at(-1)
    assert.equal(target.disabled, false)
    target.onClick()
    await flush()
    if (!active.value) {
      assert.equal(reads.length, priorReads)
      active.value = true
      await flush()
    }
    assert.deepEqual(reads.slice(priorReads), ['land-cover'])
    assert.deepEqual(models(root), currentOptions)
  }

  active.value = false
  await flush()
  await change('v1', '设为当前版本', [[10, '地物模型 · v1']])
  await change('v2', '设为当前版本', [[10, '地物模型 · v2']])
  await change('v2', '停用版本', [])
  await change('v2', '恢复为当前版本', [[10, '地物模型 · v2']])
  assert.deepEqual(mutations, [[20, 'production'], [21, 'production'], [21, 'offline'], [21, 'restore']])
})

test('T04-07 返回业务页时管理操作仍在途，成功回包后重读活跃目录并拒绝写入旧响应', async t => {
  const managing = shallowRef(false)
  const change = Promise.withResolvers()
  const oldRead = Promise.withResolvers()
  const nextVersion = { ...version, id: 21, version: 'v2' }
  let production = version
  let reads = 0
  respond = ({ url, method }) => {
    if (url === '/images') return emptyImages
    if (url === '/models/list') {
      reads++
      if (reads === 2) return oldRead.promise
      return catalog([{ ...landModel, version: production, production_version_id: production.id }])
    }
    if (url === '/models/10/versions') return { production_version_id: production.id, items: [
      { ...version, validation_status: 'PASSED', usage_status: 'CURRENT', allowed_actions: ['offline'] },
      { ...nextVersion, validation_status: 'PASSED', usage_status: 'INACTIVE', allowed_actions: ['set_current', 'offline'] },
    ] }
    if (url.endsWith('/diagnostics')) return { version_id: 20, version: 'v1', status: 'AVAILABLE', identity: {}, attempts: [] }
    assert.equal(method, 'post')
    assert.equal(url, '/models/10/versions/21/production')
    return change.promise
  }
  const { root } = mount(t, () => managing.value
    ? h(ModelVersions, { modelId: 10, modelName: '地物模型', canManage: true }) : h(Identification))
  await flush()
  assert.deepEqual(models(root), [[10, '地物模型 · v1']])

  managing.value = true
  await flush()
  button(root, '设为当前版本').onClick()
  await flush()
  managing.value = false
  await flush()
  assert.equal(reads, 2)

  production = nextVersion
  change.resolve({ production_version_id: nextVersion.id })
  await flush()
  oldRead.resolve(catalog([landModel]))
  await flush()
  assert.equal(reads, 3)
  assert.deepEqual(models(root), [[10, '地物模型 · v2']])
})

test('T04-07 二值页卸载并重新打开后，不复用离开前仍在途的目录', async t => {
  const active = shallowRef(true)
  const delayed = Promise.withResolvers()
  const binary = { ...landModel, id: 11, model_name: '二值模型', model_type: 'change-detection', business_capabilities: ['binary-change'] }
  const nextVersion = { ...version, id: 21, version: 'v2' }
  let reads = 0
  respond = ({ url }) => {
    assert.equal(url, '/models/list')
    reads++
    return reads === 1 ? delayed.promise : catalog([{ ...binary, production_version_id: nextVersion.id, version: nextVersion }])
  }
  const { root } = mount(t, () => active.value ? h(Binary) : null)
  await flush()
  active.value = false
  await flush()
  active.value = true
  await flush()
  delayed.resolve(catalog([binary]))
  await flush()
  assert.equal(reads, 2)
  assert.deepEqual(models(root, '请选择检测模型'), [[11, '二值模型 · v2']])
})

test('T04-06 一个地物页面离开时，另一个页面仍能接收共同等待的目录', async t => {
  const identificationActive = shallowRef(true)
  const delayed = Promise.withResolvers()
  let reads = 0
  respond = ({ url }) => {
    if (url === '/images') return emptyImages
    assert.equal(url, '/models/list')
    reads++
    return delayed.promise
  }
  const { root } = mount(t, () => h('div', [
    identificationActive.value ? h(Identification) : null,
    h(Classification),
  ]))
  await flush()
  identificationActive.value = false
  await flush()
  delayed.resolve(catalog([landModel]))
  await flush()
  assert.equal(reads, 1)
  assert.deepEqual(models(root), [[10, '地物模型 · v1']])
})

test('退出清空两个业务目录，换号后拒绝应用旧会话响应', async t => {
  const switchPage = shallowRef(false)
  const oldRequest = Promise.withResolvers()
  const binary = { ...landModel, id: 11, model_name: '账号 A 的二值模型', model_type: 'change-detection', business_capabilities: ['binary-change'] }
  const newModel = { ...landModel, id: 12, model_name: '账号 B 的地物模型' }
  const reads = []
  respond = ({ url, headers, params }) => {
    if (url === '/images') return emptyImages
    assert.equal(url, '/models/list')
    const token = headers.Authorization
    reads.push([token, params.business])
    if (token === 'Bearer first-token') {
      return params.business === 'binary-change' ? catalog([binary]) : oldRequest.promise
    }
    assert.equal(token, 'Bearer second-token')
    return catalog([newModel])
  }
  const { root, users } = mount(t, () => h('div', [
    h(Binary), h(Identification), switchPage.value ? h(Classification) : null,
  ]))
  await flush()
  assert.deepEqual(models(root, '请选择检测模型'), [[11, '账号 A 的二值模型 · v1']])
  users.endSession(users.sessionVersion)
  await flush()
  assert.deepEqual(models(root, '请选择检测模型'), [])

  users.startSession({ token: 'second-token', userInfo: { ...user, id: 8 } }, users.sessionVersion)
  switchPage.value = true
  await flush()
  assert.deepEqual(models(root), [[12, '账号 B 的地物模型 · v1']])
  oldRequest.resolve(catalog([landModel]))
  await flush()
  assert.deepEqual(models(root), [[12, '账号 B 的地物模型 · v1']])
  assert.deepEqual(reads, [
    ['Bearer first-token', 'binary-change'], ['Bearer first-token', 'land-cover'], ['Bearer second-token', 'land-cover'],
  ])
})

test('T04-08 识别模型下架后，原任务继续按提交编号读取且不可用该模型再提交', async t => {
  const active = shallowRef(true)
  const status = Promise.withResolvers()
  const taskRequests = []
  const imageVersion = '1'.repeat(32)
  let requestId
  const receipt = () => ({
    request_id: requestId, result_id: 'original-result', task_id: 20, attempt_no: 1, current_attempt_no: 1,
    latest_request_id: requestId, latest_result_id: 'original-result',
    updated_at: '2026-12-30T01:23:45Z', source_image_id: 1, source_model_id: 10,
    image_content_version: imageVersion, image_content_sha256: 'a'.repeat(64),
  })
  let available = true
  respond = ({ url, data }) => {
    if (url === '/models/list') return catalog(available ? [landModel] : [])
    if (url === '/exports/vector') return null
    if (url === '/images') return { ...emptyImages, total: 1, totalPages: 1, items: [{
      id: 1, image_name: '测试影像', bbox: [100, 30, 102, 31], wms_url: null, layer_name: null, content_version: imageVersion,
    }] }
    taskRequests.push([url, data === undefined ? undefined : JSON.parse(data)])
    if (url === '/identification-results') {
      requestId = JSON.parse(data).request_id
      return { ...receipt(), status: 'PROCESSING' }
    }
    if (url === `/identification-results/requests/${requestId}`) {
      return status.promise.then(() => ({
        ...receipt(), status: 'SUCCEEDED',
        model: { id: 10, name: landModel.model_name, version_id: version.id, version: version.version, status: 'OFFLINE' },
      }))
    }
    if (url === '/identification-results/original-result/render') return new Blob(['preview'])
    throw new Error(`未知请求 ${url}`)
  }
  const { root } = mount(t, () => h(KeepAlive, null, { default: () => active.value ? h(Identification) : null }))
  await flush()
  selector(root, '请选择影像').onChange(1)
  selector(root, '请选择模型').onChange(10)
  await flush()
  assert.equal(button(root, '地物识别').disabled, false)
  button(root, '地物识别').onClick()
  await flush()
  active.value = false
  await flush()
  available = false
  active.value = true
  await flush()
  assert.deepEqual(models(root), [])

  status.resolve()
  await flush()
  assert.ok(button(root, '清除结果'))
  assert.equal(button(root, '地物识别').disabled, true)
  assert.equal(selector(root, '请选择模型')['model-value'], null)
  assert.match(textOf(root), /v1.*原版本已停用/)
  assert.match(textOf(root), /这个模型现在不能用于地物识别，请换一个模型。/)
  button(root, '地物识别').onClick()
  await flush()
  assert.ok(button(root, '清除结果'))
  assert.match(requestId, /^[a-f0-9-]{36}$/)
  assert.deepEqual(taskRequests, [
    ['/identification-results', {
      request_id: requestId, image_id: 1, model_id: 10, image_content_version: imageVersion,
      selected_model_version_id: version.id, selected_model_version: version.version,
    }],
    [`/identification-results/requests/${requestId}`, undefined],
    ['/identification-results/original-result/render', undefined],
  ])
})
