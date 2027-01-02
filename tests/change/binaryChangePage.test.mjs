/* eslint vue/one-component-per-file: "off" -- Component integration test with local UI stubs. */
import assert from 'node:assert/strict'
import { resolveObjectURL } from 'node:buffer'
import test from 'node:test'
import { setImmediate, setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { createPinia } from 'pinia'
import { defineComponent, h, nextTick, shallowReactive } from 'vue'
import { installTestStorage } from '../support/webStorage.mjs'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'

const runtime = {}
test.beforeEach(context => {
  installTestStorage(context)
  installTestStorage(context, 'sessionStorage')
  runtime.route = shallowReactive({ name: 'BinaryChange', query: {} })
  runtime.vectorQuery = () => null
  runtime.vectorDownload = () => assert.fail('不应领取矢量')
})
globalThis.__binaryChangePageTest = runtime
const server = await createTestServer({
  ssr: { noExternal: ['vue-router'] },
  server: { hmr: false },
  plugins: [{
    name: 'binary-change-page-test',
    enforce: 'pre',
    resolveId(id) {
      if (id === 'vue-router') return '\0binary-change:router'
    },
    load(id) {
      if (id === '\0binary-change:router') return `
        export const useRouter = () => {
          const route = globalThis.__binaryChangePageTest.route
          return {
            push: (...args) => globalThis.__binaryChangePageTest.push(...args),
            replace: async location => {
              route.query = Object.fromEntries(Object.entries(location.query).map(([key, value]) => [key, String(value)]))
              route.hash = location.hash ?? ''
            },
          }
        }
        export const useRoute = () => globalThis.__binaryChangePageTest.route
      `
      if (id.endsWith('/utils/http/request.ts')) {
        return `export default {
          get: (path, options) => path === '/exports/vector'
            ? globalThis.__binaryChangePageTest.vectorQuery(options.params)
            : globalThis.__binaryChangePageTest.get(path, options),
          post: (path, ...args) => /^\\/exports\\/\\d+\\/download$/.test(path)
            ? globalThis.__binaryChangePageTest.vectorDownload(Number(path.split('/')[2]))
            : globalThis.__binaryChangePageTest.post(path, ...args)
        }`
      }
      if (id.endsWith('/ImageSelectionTable.vue')) {
        return `import { defineComponent, h } from 'vue'
          export default defineComponent({ setup(_, { attrs }) {
            return () => h('image-selection-table', attrs)
          } })`
      }
      if (id.endsWith('.vue')) return compileTestComponent(id, 'binary-change-page-test')
    },
  }],
})

const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
const { useModelCatalogStore } = await server.ssrLoadModule('/src/stores/modelCatalog.ts')
const user = { id: 8, username: '测试账号', telNum: '13800000000', is_admin: false, phone_verified: true }

function mount(Component, props) {
  const root = { children: [] }
  const app = renderer.createApp(Component, props)
  const pinia = createPinia()
  app.use(pinia)
  const users = useUsersStore(pinia)
  users.startSession({ token: 'binary-test-token', userInfo: user }, users.sessionVersion)
  for (const name of ['el-button', 'el-select', 'el-option', 'el-alert', 'el-progress', 'ElSteps', 'ElStep', 'RouterLink']) {
    app.component(name, defineComponent({
      setup(_, { attrs, slots }) {
        return () => h(name, attrs, slots.default ? slots.default() : [])
      },
    }))
  }
  app.component('ElDialog', defineComponent({
    props: { modelValue: Boolean },
    setup(props, { slots }) {
      return () => props.modelValue ? h('el-dialog', {}, [...slots.default(), ...(slots.footer?.() ?? [])]) : null
    },
  }))
  app.mount(root)
  return { root, app, users, pinia }
}

function nodes(node) { return [node, ...(node.children || []).flatMap(nodes)] }
function textOf(node) { return nodes(node).map(child => child.text || '').join(' ') }
async function flush() { await setImmediate(); await nextTick() }
async function mountPage() {
  const { default: Page } = await server.ssrLoadModule(fileURLToPath(
    new URL('../../src/views/change/binary/index.vue', import.meta.url),
  ))
  const instance = mount(Page)
  await flush()
  return instance
}

test.after(async () => {
  delete globalThis.__binaryChangePageTest
  await server.close()
})

const task = {
  task_id: '0123456789abcdef0123456789abcdef',
  status: 'SUCCEEDED',
  source: {
    before: { id: 10, name: '前期样例', capture_date: '2024-01-01' },
    after: { id: 11, name: '后期样例', capture_date: '2025-01-01' },
    model: { id: 12, name: '原模型', version_id: 13, version: 'v1.3.2', threshold: 0.67 },
  },
  failure: null,
  cleanup_pending: false,
  started_at: '2026-12-02T11:00:00Z',
  finished_at: '2026-12-02T11:00:01Z',
}

const taskPath = `/binary-change-tasks/${task.task_id}`
const resultPath = taskPath + '/result'
const detail = {
  ...task,
  raster_status: 'available',
  raster_message: null,
  changed_pixels: 0,
  changed_area_m2: 0,
  valid_area_m2: 1_000_000,
  change_ratio: 0,
  artifact: { width: 5, height: 8, crs: 'EPSG:4528', valid_pixels: 31, nodata: 255 },
  raster_url: '/api' + resultPath + '/raster',
  preview_url: '/api' + resultPath + '/preview',
  report_url: '/api' + resultPath + '/report.pdf',
}

const modelPage = {
  items: [{
    id: 12, model_name: '外部二值模型', model_type: 'change-detection',
    production_version_id: 13, version: { id: 13, status: 'AVAILABLE', version: 'v1.3.2', input_description: '双时相 RGB 影像', input_bands: [1, 2, 3] },
    availability: 'AVAILABLE', business_capabilities: ['binary-change'],
  }],
  total: 1,
  page: 1,
  pageSize: 100,
}

async function fillDetectionForm(root) {
  nodes(root).find(node => node.tag === 'el-select' && node['aria-label'] !== '显示单位')['onUpdate:modelValue'](12)
  const [before, after] = nodes(root).filter(node => node.tag === 'image-selection-table')
  before.onSelect({ id: 10, image_name: '甲', content_version: 'a'.repeat(32) })
  after.onSelect({ id: 11, image_name: '乙', content_version: 'b'.repeat(32) })
  await nextTick()
  return nodes(root).find(node => node.tag === 'el-button' && textOf(node).includes('开始检测'))
}

test('二值检测选中缺版本的时期后核对详情，提交绑定选图时的两个版本', async t => {
  const details = Promise.withResolvers()
  const earlier = { id: 10, image_name: '甲', img_path: 'before.tif', content_version: null }
  const later = { id: 11, image_name: '乙', img_path: 'after.tif', content_version: 'b'.repeat(32) }
  const detailRequests = []
  const submissions = []
  runtime.get = async path => {
    if (path === '/models/list') return modelPage
    detailRequests.push(path)
    return details.promise
  }
  runtime.post = async (_path, input) => {
    submissions.push(input)
    return { ...task, status: 'QUEUED', request_id: input.request_id }
  }
  const { root, app } = await mountPage()
  t.after(() => { details.resolve(earlier); app.unmount() })
  const start = () => nodes(root).find(node => node.tag === 'el-button' && textOf(node).includes('开始检测'))
  nodes(root).find(node => node.tag === 'el-select' && node['aria-label'] !== '显示单位')['onUpdate:modelValue'](12)
  const [before, after] = nodes(root).filter(node => node.tag === 'image-selection-table')
  before.onSelect(earlier)
  after.onSelect(later)
  await flush()
  assert.equal(start().disabled, true)
  assert.deepEqual(detailRequests, ['/images/10'])
  details.resolve({ ...earlier, content_version: 'a'.repeat(32) })
  await flush()
  await start().onClick()
  assert.equal(submissions[0].before_content_version, 'a'.repeat(32))
  assert.equal(submissions[0].after_content_version, 'b'.repeat(32))
  assert.deepEqual(detailRequests, ['/images/10'])
})

test('二值检测首次保存后保留真实排队状态和本人任务入口，切换账号清空回执', async t => {
  const accepted = Promise.withResolvers()
  const reads = []
  let current
  runtime.post = async (_path, { request_id }) => ({ ...await accepted.promise, request_id })
  runtime.get = async path => {
    if (path === '/models/list') return modelPage
    reads.push(path)
    if (path === taskPath) return current
    return await new Promise(() => {})
  }
  const { root, app, users } = await mountPage()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => app.unmount())
  const receipt = () => nodes(root).find(node => node['aria-label'] === '已受理任务')
  const button = await fillDetectionForm(root)
  const submission = button.onClick()
  await nextTick()
  assert.ok(!receipt(), '未收到回执时不显示已受理')
  assert.match(textOf(root), /正在提交检测任务.*请留在本页/)

  accepted.resolve({ ...task, personal_task_id: 34, status: 'QUEUED', started_at: null, finished_at: null })
  await submission
  await flush()
  assert.equal(runtime.route.query.task, '34')
  assert.match(textOf(root), /正在排队，轮到后会自动开始/)
  assert.match(textOf(receipt()), /可以离开本页.*任务编号 34/)
  assert.deepEqual(nodes(receipt()).find(node => node.tag === 'RouterLink').to, { name: 'TaskCenter', query: { task: 34 } })
  assert.deepEqual(reads, [])

  current = { ...task, personal_task_id: 34, status: 'CANCELLED', started_at: null }
  t.mock.timers.tick(2000)
  await flush()
  assert.match(textOf(root), /已取消排队/)
  assert.ok(!receipt(), '取消后不显示等待进度')
  assert.match(textOf(root), /任务编号 34/)
  assert.doesNotMatch(textOf(root), /可以离开本页/)

  users.startSession({ token: 'new-token', userInfo: { ...user, id: 9 } }, users.sessionVersion)
  await flush()
  assert.ok(!receipt(), '换账号后不显示原任务回执')
  assert.doesNotMatch(textOf(root), /任务编号 34|正在排队，轮到后会自动开始/)
})

test('二值检测从提交确认、排队、检测到完成依次反馈，完成后显示结果', async t => {
  const accepted = Promise.withResolvers()
  let current = { ...task, status: 'RUNNING', finished_at: null }
  runtime.post = async (_path, { request_id }) => ({ ...await accepted.promise, request_id })
  runtime.get = async path => {
    if (path === '/models/list') return modelPage
    if (path === taskPath) return current
    if (path === resultPath) return detail
    if (path === resultPath + '/preview') return new Blob(['preview'], { type: 'image/png' })
    assert.fail(`未知接口 ${path}`)
  }
  const { root, app } = await mountPage()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => app.unmount())
  const stage = () => nodes(root).find(node => node.tag === 'ElSteps')
  const progress = () => nodes(root).find(node => node['aria-label'] === '检测进度')
  const button = await fillDetectionForm(root)
  const submission = button.onClick()
  await nextTick()
  assert.match(textOf(root), /正在提交检测任务.*请留在本页/)
  assert.equal(stage(), undefined)
  assert.equal(button.disabled, true)
  accepted.resolve({ ...task, status: 'QUEUED', started_at: null, finished_at: null, wait_reason: 'WORKER_OFFLINE' })
  await submission
  await flush()
  assert.deepEqual(nodes(stage()).filter(node => node.tag === 'ElStep').map(node => node.title), ['排队', '正在检测', '完成'])
  assert.equal(stage().active, 0)
  assert.equal(progress().scrollsIntoView, 1)
  assert.match(textOf(root), /推理服务尚未启动.*原模型 · v1\.3\.2.*可以离开本页/)

  t.mock.timers.tick(2000)
  await flush()
  assert.equal(stage().active, 1)
  assert.match(textOf(root), /正在检测…/)

  current = task
  t.mock.timers.tick(2000)
  await flush()
  assert.equal(stage().active, 3)
  assert.equal(progress().scrollsIntoView, 1)
  assert.match(textOf(root), /检测完成，未发现变化（0 个图斑）/)

  const [, after] = nodes(root).filter(node => node.tag === 'image-selection-table')
  after.onSelect({ id: 21, image_name: '丙', content_version: 'c'.repeat(32) })
  await flush()
  assert.equal(stage(), undefined)
  assert.doesNotMatch(textOf(root), /检测完成，未发现变化/)
})

test('原二值检测页取消排队后显示终态，相同输入只能明确新建', async t => {
  runtime.route.query = {}
  let current = { ...task, personal_task_id: 34, attempt_no: 1, can_cancel: true,
    status: 'QUEUED', started_at: null, finished_at: null }
  const requests = []
  runtime.post = async (path, body) => {
    if (path === '/tasks/34/cancel') {
      assert.deepEqual(body, { expected_attempt_no: 1 })
      current = { ...current, status: 'CANCELLED', can_cancel: false }
      return null
    }
    assert.equal(path, '/binary-change-tasks')
    requests.push(body)
    return { ...current, request_id: body.request_id }
  }
  runtime.get = async path => {
    if (path === '/models/list') return modelPage
    if (path === `/tasks/${current.personal_task_id}`) return {
      id: current.personal_task_id, kind: 'binary_change', title: '前期 → 后期', status: current.status,
      phase: current.status, revision: 1, created_at: '2026-12-02T11:00:00Z', updated_at: '2026-12-02T11:00:00Z',
      periods: null, queue_position: null, wait_reason: null, failure_reason: null,
      retry_unavailable_reason: null, legacy_unverified: false, attempts: [],
      target: { kind: 'binary_change', id: current.task_id, before_sha256: 'a'.repeat(64), after_sha256: 'b'.repeat(64) },
    }
    if (path === '/images/10') return { id: 10, image_name: '前期', content_version: 'a'.repeat(32) }
    if (path === '/images/11') return { id: 11, image_name: '后期', content_version: 'b'.repeat(32) }
    assert.equal(path, taskPath)
    return current
  }
  const { root, app } = await mountPage()
  t.after(() => app.unmount())
  const button = label => nodes(root).find(node => ['el-button', 'ElButton'].includes(node.tag) && textOf(node).trim() === label)
  await (await fillDetectionForm(root)).onClick()
  await flush()
  await button('取消排队').onClick()
  await nextTick()
  await button('确认取消').onClick()
  await flush()
  assert.match(textOf(root), /已取消排队/)
  assert.equal(button('使用原版本和阈值重试'), undefined)
  assert.equal(requests.length, 1)
  current = { ...current, personal_task_id: 35, status: 'QUEUED', can_cancel: true }
  await button('使用当前版本 v1.3.2 新建').onClick()
  await flush()
  assert.equal(requests.length, 2)
  assert.notEqual(requests[0].request_id, requests[1].request_id)
})

test('原二值检测页停止后保留选择，模型重新启用后可按新版新建', async t => {
  runtime.route.query = {}
  let current = { ...task, personal_task_id: 34, attempt_no: 1, can_stop: true, status: 'RUNNING', finished_at: null }
  let writes = 0
  let newSubmission
  let availableModels = modelPage
  const personalTask = () => ({
    id: current.personal_task_id, kind: 'binary_change', title: '前期 → 后期', status: current.status,
    current_attempt_no: current.attempt_no, can_stop: current.can_stop,
    phase: current.status, revision: writes, created_at: '2026-12-02T11:00:00Z', updated_at: '2026-12-02T11:00:00Z',
    periods: null, queue_position: null, wait_reason: null, failure_reason: null,
    retry_unavailable_reason: null, legacy_unverified: false, attempts: [],
    target: { kind: 'binary_change', id: current.task_id, before_sha256: 'a'.repeat(64), after_sha256: 'b'.repeat(64) },
  })
  runtime.post = async (path, body) => {
    writes++
    if (path === '/tasks/34/stop') {
      assert.deepEqual(body, { expected_attempt_no: 1 })
      current = { ...current, status: 'STOPPING', can_stop: false }
      return personalTask()
    }
    assert.equal(path, '/binary-change-tasks')
    if (writes === 3) newSubmission = body
    return { ...current, request_id: body.request_id }
  }
  runtime.get = async path => {
    if (path === '/models/list') return availableModels
    if (path === '/tasks/34') return personalTask()
    if (path === '/images/10') return { id: 10, image_name: '前期' }
    if (path === '/images/11') return { id: 11, image_name: '后期' }
    assert.equal(path, taskPath)
    return current
  }
  const { root, app, pinia } = await mountPage()
  t.after(() => app.unmount())
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const button = label => nodes(root).find(node => ['el-button', 'ElButton'].includes(node.tag) && textOf(node).trim() === label)
  await (await fillDetectionForm(root)).onClick()
  await flush()
  await button('停止任务').onClick()
  await flush()
  await button('确认停止').onClick()
  await flush()
  assert.match(textOf(root), /正在停止/)
  assert.equal(button('使用当前版本 v1.3.2 新建'), undefined)

  current = { ...current, status: 'STOPPED', current_model: null }
  t.mock.timers.tick(2000)
  await flush()
  assert.match(textOf(root), /前期.*后期.*已停止/)
  assert.equal(button('当前没有可用版本').disabled, true)
  assert.equal(button('使用原版本和阈值重试'), undefined)
  assert.equal(writes, 2)

  const model = modelPage.items[0]
  availableModels = { ...modelPage, items: [{ ...model, production_version_id: 14,
    version: { ...model.version, id: 14, version: 'v1.4.0', input_description: '新版本影像要求' },
  }] }
  useModelCatalogStore(pinia).refreshAfterProductionChange()
  await flush()
  assert.equal(button('使用当前版本 v1.4.0 新建').disabled, false)
  assert.match(textOf(root), /新版本影像要求/)
  assert.doesNotMatch(textOf(root), /当前没有可用版本|这个模型现在不能用于检测/)
  await button('使用当前版本 v1.4.0 新建').onClick()
  assert.equal(newSubmission.selected_version_id, 14)
  assert.equal(newSubmission.selected_version, 'v1.4.0')
  assert.equal(writes, 3)
})

test('二值查询出错时保留已知阶段，手动查询与退避共用同一轮轮询并自动恢复', async t => {
  const manualResponse = Promise.withResolvers()
  let queries = 0
  runtime.post = async (_path, { request_id }) => ({ ...task, request_id, status: 'QUEUED', started_at: null, finished_at: null })
  runtime.get = async path => {
    if (path === '/models/list') return modelPage
    assert.equal(path, taskPath)
    queries++
    if (queries === 1) throw { isAxiosError: true, code: 'ERR_NETWORK' }
    if (queries === 2) return manualResponse.promise
    return { ...task, status: 'RUNNING', finished_at: null }
  }
  const { root, app } = await mountPage()
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  t.after(() => app.unmount())
  const button = await fillDetectionForm(root)
  await button.onClick()
  const stage = () => nodes(root).find(node => node.tag === 'ElSteps')
  const queryButton = () => nodes(root).find(node => node.tag === 'el-button' && textOf(node).includes('刷新任务状态'))

  t.mock.timers.tick(2000)
  await flush()
  assert.equal(stage().active, 0)
  assert.match(textOf(root), /网络中断.*上次查到的进度.*自动/)
  assert.match(textOf(root), /本页已等待 2 秒/)
  t.mock.timers.tick(2000)
  await flush()
  assert.equal(queries, 1)
  assert.match(textOf(root), /本页已等待 4 秒/)

  const manual = queryButton().onClick()
  await nextTick()
  assert.equal(queryButton().loading, true)
  await queryButton().onClick()
  manualResponse.reject({ isAxiosError: true, code: 'ERR_NETWORK' })
  await manual
  t.mock.timers.tick(7999)
  await flush()
  assert.equal(queries, 2)
  t.mock.timers.tick(1)
  await flush()
  assert.equal(queries, 3)
  assert.equal(stage().active, 1)
  assert.doesNotMatch(textOf(root), /网络中断|本页已等待/)

  t.mock.timers.tick(2000)
  await flush()
  assert.equal(queries, 4)
})

test('二值任务超时收尾时保留失败原因，收尾完成后停止查询且可换影像', async t => {
  let queries = 0
  const failed = {
    ...task, status: 'TIMEOUT', cleanup_pending: true, finished_at: null,
    failure: { code: 'TIMEOUT', message: '检测耗时超过上限。' },
  }
  runtime.post = async (_path, { request_id }) => ({ ...task, request_id, status: 'RUNNING', finished_at: null })
  runtime.get = async path => {
    if (path === '/models/list') return modelPage
    assert.equal(path, taskPath)
    return ++queries === 1 ? failed : { ...failed, cleanup_pending: false, finished_at: task.finished_at }
  }
  const { root, app } = await mountPage()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => app.unmount())
  const button = await fillDetectionForm(root)
  await button.onClick()
  t.mock.timers.tick(2000)
  await flush()
  assert.match(textOf(root), /检测超时.*系统正在完成最后的处理.*检测耗时超过上限/)
  assert.doesNotMatch(textOf(root), /完成后可在“变化历史”查看结果|变化面积/)
  assert.equal(nodes(root).find(node => node.tag === 'ElSteps').active, 1)
  assert.equal(nodes(root).find(node => node.tag === 'ElStep' && node.title === '正在检测').status, 'error')
  assert.equal(button.disabled, true)

  t.mock.timers.tick(2000)
  await flush()
  assert.match(textOf(root), /检测超时.*检测耗时超过上限/)
  assert.doesNotMatch(textOf(root), /系统正在完成最后的处理|变化面积/)
  assert.equal(nodes(root).find(node => node.id === 'binary-create').disabled, false)
  t.mock.timers.tick(6000)
  await flush()
  assert.equal(queries, 2)
})

test('从任务中心回到原二值任务后只查询原任务，切换编号时隔离迟到结果', async t => {
  const queued = { ...task, status: 'QUEUED', started_at: null, finished_at: null }
  const nextId = 'fedcba9876543210fedcba9876543210'
  const nextPath = `/binary-change-tasks/${nextId}`
  const oldResponse = Promise.withResolvers()
  const queried = []
  const original = id => ({
    id, kind: 'binary_change', title: '前期 → 后期', status: 'RUNNING', phase: 'RUNNING', revision: 1,
    created_at: '2026-12-02T11:00:00Z', updated_at: '2026-12-02T11:00:00Z',
    periods: null, queue_position: null, wait_reason: null, failure_reason: null,
    retry_unavailable_reason: null, legacy_unverified: false, attempts: [],
    target: {
      kind: 'binary_change', id: id === 34 ? task.task_id : nextId,
      before_sha256: 'a'.repeat(64), after_sha256: 'b'.repeat(64),
    },
  })
  runtime.route.query = { task: '34' }
  runtime.post = async () => assert.fail('恢复原任务时不能提交检测')
  runtime.get = async (path, options) => {
    if (path === '/models/list') return modelPage
    if (path === '/tasks/34') return original(34)
    if (path === '/tasks/35') return original(35)
    if (path === '/images/10') return { id: 10, image_name: '恢复前期' }
    if (path === '/images/11') return { id: 11, image_name: '恢复后期' }
    queried.push({ path, signal: options.signal })
    if (path === taskPath) return queried.length === 1 ? queued : oldResponse.promise
    assert.equal(path, nextPath)
    return { ...task, task_id: nextId, status: 'RUNNING', finished_at: null, source: {
      ...task.source, model: { ...task.source.model, name: '新任务模型' },
    } }
  }
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] })
  const { root, app } = await mountPage()
  t.after(() => app.unmount())
  const stage = () => nodes(root).find(node => node.tag === 'ElSteps')
  assert.match(textOf(root), /恢复前期.*恢复后期.*原模型.*本页已等待 0 秒/)
  assert.equal(stage().active, 0)
  assert.equal(nodes(root).find(node => node['aria-label'] === '检测进度').scrollsIntoView, 0)
  t.mock.timers.tick(2000)
  await flush()
  assert.deepEqual(queried.map(query => query.path), [taskPath, taskPath])

  runtime.route.query = { task: '35' }
  await flush()
  assert.equal(stage().active, 1)
  assert.equal(queried[1].signal.aborted, true)
  assert.match(textOf(root), /新任务模型/)
  oldResponse.resolve(task)
  await flush()
  assert.equal(stage().active, 1)
  assert.doesNotMatch(textOf(root), /检测完成|本页已等待/)

  runtime.route.query = {}
  await flush()
  assert.equal(stage(), undefined)
  t.mock.timers.tick(6000)
  await flush()
  assert.deepEqual(queried.map(query => query.path), [taskPath, taskPath, nextPath])
})

test('重复提交返回原任务时，检测页显示已知统计并可重新检查暂不可读的变化图', async (t) => {
  const original = { ...detail, changed_pixels: 2, changed_area_m2: 80_000, change_ratio: 0.08 }
  let readable = false
  const reads = []
  runtime.get = async path => {
    if (path === '/models/list') return modelPage
    reads.push(path)
    if (path === resultPath) return readable ? original : {
      ...original,
      raster_status: 'temporarily_unreadable',
      raster_message: '暂时无法读取二值检测结果文件，请稍后重新检查',
      preview_url: null, raster_url: null, report_url: null,
    }
    assert.equal(path, resultPath + '/preview')
    return new Blob(['restored-preview'], { type: 'image/png' })
  }
  const submissions = []
  runtime.post = async (path, payload) => {
    if (path === resultPath + '/check') {
      reads.push(path)
      assert.equal(payload, undefined)
      return original
    }
    submissions.push([path, payload])
    return { ...task, request_id: payload.request_id }
  }
  const { root, app } = await mountPage()
  t.after(() => app.unmount())
  nodes(root).find(node => node.tag === 'el-select' && node['aria-label'] !== '显示单位')['onUpdate:modelValue'](12)
  const [before, after] = nodes(root).filter(node => node.tag === 'image-selection-table')
  before.onSelect({ id: 10, image_name: '前期样例', content_version: 'a'.repeat(32) })
  after.onSelect({ id: 11, image_name: '后期样例', content_version: 'b'.repeat(32) })
  const button = label => nodes(root).find(node => ['el-button', 'button'].includes(node.tag) && textOf(node).trim() === label)
  await nextTick()
  await button('开始检测').onClick()
  await flush()
  const visible = textOf(root)
  assert.match(visible, /暂时无法读取二值检测结果文件/)
  assert.match(visible, /前期影像\s+前期样例.*后期影像\s+后期样例.*实际版本\s+v1.3.2.*判定阈值\s+0.67/)
  assert.match(visible, /变化面积\s+8 公顷.*两期共同有效面积\s+100 公顷.*变化占比\s+8%/)
  assert.equal(button('下载 GeoTIFF').disabled, true)
  assert.ok(button('导出 PDF'), '已生成的 PDF 仍可查询')
  assert.doesNotMatch(visible, /删除这条历史/)
  assert.deepEqual(reads, [resultPath])

  readable = true
  await button('重新检查').onClick()
  await flush()
  assert.doesNotMatch(textOf(root), /暂时无法读取二值检测结果文件/)
  assert.equal(button('下载 GeoTIFF').disabled, false)
  assert.equal(await resolveObjectURL(nodes(root).find(node => node.tag === 'img').src).text(), 'restored-preview')
  assert.deepEqual(reads, [resultPath, resultPath + '/check', resultPath + '/preview'])
  assert.equal(submissions.length, 1)
  const [[path, { request_id, ...payload }]] = submissions
  assert.equal(path, '/binary-change-tasks')
  assert.match(request_id, /^[0-9a-f-]{36}$/)
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), {
    before_image_id: 10, after_image_id: 11, before_content_version: 'a'.repeat(32), after_content_version: 'b'.repeat(32),
    model_id: 12, selected_version_id: 13, selected_version: 'v1.3.2',
  })
})

test('受损二值结果经本人确认修复，处理期间保留旧统计，成功后恢复同一历史的变化图', async t => {
  const { default: Detail } = await server.ssrLoadModule('/src/components/change/BinaryChangeResultDetail.vue')
  const original = {
    ...detail,
    raster_status: 'missing',
    raster_message: '二值变化图文件已丢失',
    raster_url: null, preview_url: null, report_url: null,
    changed_pixels: 2, changed_area_m2: 80_000, change_ratio: 0.08,
    repair_allowed: true,
  }
  const posts = []
  const response = Promise.withResolvers()
  let repair = null
  runtime.post = async (path, payload) => {
    assert.equal(path, resultPath + '/repairs')
    posts.push(payload)
    return response.promise
  }
  runtime.get = async path => {
    if (path === resultPath) return { ...repair?.status === 'SUCCEEDED' ? detail : original, repair }
    if (path === resultPath + '/preview') return new Blob(['repaired-preview'], { type: 'image/png' })
    assert.equal(path, `${resultPath}/repairs/requests/${repair.request_id}`)
    return repair
  }
  const { root, app } = mount(Detail, { taskId: task.task_id })
  t.after(() => app.unmount())
  const button = label => nodes(root).find(node => node.tag === 'el-button' && textOf(node).trim() === label)
  await flush()
  assert.match(textOf(root), /二值变化图文件已丢失.*变化面积\s+8 公顷/)
  assert.equal(button('下载 GeoTIFF').disabled, true)
  assert.deepEqual(posts, [])

  button('使用原版本修复').onClick()
  await flush()
  assert.match(textOf(root), /v1\.3\.2.*0\.67/)
  assert.deepEqual(posts, [])
  const confirm = button('确认修复')
  const submitted = confirm.onClick()
  void confirm.onClick()
  assert.equal(posts.length, 1)
  repair = {
    id: '0123456789abcdef0123456789abcdea', task_id: task.task_id, request_id: posts[0].request_id, personal_task_id: 94,
    status: 'QUEUED', execution_stage: null, failure: null, created_at: task.started_at, finished_at: null,
  }
  response.resolve(repair)
  await submitted
  await flush()
  assert.match(textOf(root), /修复排队中.*变化面积\s+8 公顷/)

  repair = { ...repair, status: 'SUCCEEDED', finished_at: task.finished_at }
  await button('查询修复进度').onClick()
  await flush()
  assert.match(textOf(root), /修复成功/)
  assert.equal(button('下载 GeoTIFF').disabled, false)
  assert.equal(await resolveObjectURL(nodes(root).find(node => node.tag === 'img').src).text(), 'repaired-preview')
  assert.equal(posts.length, 1)
})

test('修复回执丢失后刷新，用原编号找回失败结果并保留原统计和有效矢量', async t => {
  const { default: Detail } = await server.ssrLoadModule('/src/components/change/BinaryChangeResultDetail.vue')
  const original = {
    ...detail, raster_status: 'corrupt', raster_message: '二值变化图文件已损坏',
    repair_allowed: true, changed_pixels: 2, changed_area_m2: 80_000, change_ratio: 0.08,
    raster_url: null, preview_url: null, report_url: null,
  }
  let post
  let found = false
  const queries = []
  runtime.post = async (path, payload) => {
    assert.equal(path, resultPath + '/repairs')
    assert.equal(post, undefined)
    post = payload
    throw Object.assign(new Error('connectivity lost'), { isAxiosError: true, code: 'ERR_NETWORK' })
  }
  runtime.get = async path => {
    if (path === resultPath) return original
    assert.equal(path, `${resultPath}/repairs/requests/${post.request_id}`)
    queries.push(path)
    if (!found) throw { isAxiosError: true, response: { status: 404, data: { code: 404,
      data: { error_code: 'BINARY_REPAIR_REQUEST_UNKNOWN', resubmission_allowed: true },
    } } }
    return {
      id: '0123456789abcdef0123456789abcdea', task_id: task.task_id, request_id: post.request_id,
      personal_task_id: 94, status: 'FAILED', execution_stage: null,
      failure: { code: 'BINARY_REPAIR_MISMATCH', message: '修复文件和原成果校验结果不一致。' },
      created_at: task.started_at, finished_at: task.finished_at,
    }
  }
  runtime.vectorQuery = query => ({ ...query, id: 81, status: 'ready',
    expires_at: new Date(Date.now() + 3600000).toISOString(), size_bytes: 500, reason: null })
  const initial = mount(Detail, { taskId: task.task_id })
  let root = initial.root
  const button = label => nodes(root).find(node => ['el-button', 'button'].includes(node.tag) && textOf(node).trim() === label)
  await flush()
  button('使用原版本修复').onClick()
  await flush()
  await button('确认修复').onClick()
  await flush()
  assert.match(textOf(root), /暂未确认这次修复是否已受理/)
  assert.equal(queries.length, 1)
  initial.app.unmount()

  found = true
  const reopened = mount(Detail, { taskId: task.task_id })
  root = reopened.root
  t.after(() => reopened.app.unmount())
  await flush()
  assert.match(textOf(root), /上次修复失败.*校验结果不一致.*变化面积\s+8 公顷/)
  assert.equal(button('下载矢量').disabled, false)
  assert.equal(button('下载 GeoTIFF').disabled, true)
  assert.deepEqual(queries, [queries[0], queries[0]])
})

test('未受理的修复显示最新条件，重新检查恢复后结束核对并保留矢量格式', async t => {
  const { default: Detail } = await server.ssrLoadModule('/src/components/change/BinaryChangeResultDetail.vue')
  const damaged = { ...detail, raster_status: 'missing', raster_message: '变化图文件已丢失', repair_allowed: true,
    raster_url: null, preview_url: null, report_url: null }
  let result = damaged
  let requestId
  const receipts = []
  const formats = []
  runtime.vectorQuery = query => {
    formats.push(query.format)
    return { ...query, id: 81, status: 'ready', expires_at: new Date(Date.now() + 3600000).toISOString(),
      size_bytes: 500, reason: null }
  }
  runtime.post = async (path, body) => {
    if (path === resultPath + '/check') return result
    assert.equal(path, resultPath + '/repairs')
    assert.equal(requestId, undefined)
    requestId = body.request_id
    throw { isAxiosError: true, code: 'ERR_NETWORK' }
  }
  runtime.get = async path => {
    if (path === resultPath) return result
    if (path === resultPath + '/preview') return new Blob(['restored'], { type: 'image/png' })
    assert.equal(path, resultPath + '/repairs/requests/' + requestId)
    receipts.push(path)
    throw { isAxiosError: true, response: { status: 404, data: { code: 404,
      data: { error_code: 'BINARY_REPAIR_REQUEST_UNKNOWN', resubmission_allowed: true },
    } } }
  }
  const first = mount(Detail, { taskId: task.task_id })
  t.after(() => first.app.unmount())
  const root = first.root
  const format = () => nodes(root).find(node => node['aria-label'] === '矢量格式')
  const button = label => nodes(root).find(node => node.tag === 'el-button' && textOf(node).trim() === label)
  await flush()
  format().onChange({ target: { value: 'shp' } })
  await flush()
  button('使用原版本修复').onClick()
  await flush()
  await button('确认修复').onClick()
  await flush()
  assert.ok(button('再次确认修复'))
  assert.equal(receipts.length, 1)

  result = { ...damaged, repair_allowed: false, repair_unavailable_reason: '原版本已停用，无法使用原版本修复。' }
  await button('重新检查').onClick()
  await flush()
  assert.match(textOf(root), /原版本已停用，无法使用原版本修复/)
  assert.equal(button('再次确认修复'), undefined)

  result = { ...detail, repair_allowed: false }
  await button('重新检查').onClick()
  await flush()
  assert.doesNotMatch(textOf(root), /核对这次修复是否已受理|暂未确认这次修复/)
  assert.equal(button('下载 GeoTIFF').disabled, false)
  assert.equal(format().value, 'shp')
  assert.deepEqual(formats, ['gpkg', 'shp', 'shp', 'shp'])

  const reopened = mount(Detail, { taskId: task.task_id })
  t.after(() => reopened.app.unmount())
  await flush()
  assert.equal(receipts.length, 1)
})

test('换账号后忽略旧详情的迟到核对响应和修复入口', async t => {
  const { default: Detail } = await server.ssrLoadModule('/src/components/change/BinaryChangeResultDetail.vue')
  const checked = Promise.withResolvers()
  let visibleToAccount = true
  let checkSignal
  runtime.get = async path => {
    assert.equal(path, resultPath)
    if (!visibleToAccount) throw { isAxiosError: true, response: { status: 404, data: { message: '未找到二值检测结果' } } }
    return { ...detail, raster_status: 'temporarily_unreadable', raster_message: '暂时无法读取',
      raster_url: null, preview_url: null, report_url: null }
  }
  runtime.post = async (path, _, { signal }) => {
    assert.equal(path, resultPath + '/check')
    checkSignal = signal
    return checked.promise
  }
  const { root, app, users } = mount(Detail, { taskId: task.task_id })
  t.after(() => app.unmount())
  await flush()
  nodes(root).find(node => node.tag === 'el-button' && textOf(node).trim() === '重新检查').onClick()
  await flush()
  visibleToAccount = false
  users.startSession({ token: 'next-token', userInfo: { ...user, id: 9 } }, users.sessionVersion)
  await flush()
  assert.equal(checkSignal.aborted, true)
  checked.resolve({ ...detail, raster_status: 'missing', repair_allowed: true })
  await flush()
  assert.match(textOf(root), /未找到二值检测结果/)
  assert.doesNotMatch(textOf(root), /前期样例|使用原版本修复|变化面积/)
})

test('二值历史详情显示原版本已停用，仍可查看原统计和预览并下载原 GeoTIFF', async () => {
  const { default: Detail } = await server.ssrLoadModule(fileURLToPath(
    new URL('../../src/components/change/BinaryChangeResultDetail.vue', import.meta.url),
  ))
  const calls = []
  runtime.get = async (path, options) => {
    calls.push(path)
    if (path === resultPath) return {
      ...detail, original_version_status: 'OFFLINE', changed_pixels: 2, changed_area_m2: 80_000, change_ratio: 0.08,
    }
    assert.equal(options.responseType, 'blob')
    if (path === resultPath + '/preview') return new Blob(['preview'], { type: 'image/png' })
    if (path === resultPath + '/raster') return new Blob(['original-raster'], { type: 'image/tiff' })
    throw new Error('未知接口 ' + path)
  }
  const downloads = []
  const oldDocument = globalThis.document
  globalThis.document = { createElement: () => ({
    click() { downloads.push({ blob: resolveObjectURL(this.href), filename: this.download }) },
  }) }
  const { root, app } = mount(Detail, { taskId: task.task_id })
  try {
    await flush()
    const visible = textOf(root)
    for (const text of ['v1.3.2', '0.67', 'EPSG:4528', '31', '黑色', '白色', '蓝色棋盘格：无有效数据']) {
      assert.ok(visible.includes(text), text)
    }
    assert.match(visible, /变化面积\s+8 公顷/)
    assert.match(visible, /实际版本\s+v1\.3\.2.*原版本已停用/)
    assert.match(visible, /两期共同有效面积\s+100 公顷/)
    assert.match(visible, /变化占比\s+8%/)
    const preview = nodes(root).find(node => node.tag === 'img').src
    assert.equal(await resolveObjectURL(preview).text(), 'preview')
    const button = nodes(root).find(node => node.tag === 'el-button' && textOf(node).includes('下载 GeoTIFF'))
    assert.equal(button.disabled, false)
    await button.onClick()
    assert.deepEqual(calls, [resultPath, resultPath + '/preview', resultPath + '/raster'])
    assert.equal(downloads[0].filename, `binary-change-${task.task_id}.tif`)
    assert.equal(await downloads[0].blob.text(), 'original-raster')
    await setTimeout(0)
    assert.equal(await resolveObjectURL(preview).text(), 'preview')
  } finally {
    app.unmount()
    if (oldDocument === undefined) delete globalThis.document
    else globalThis.document = oldDocument
  }
})

test('详情打开后下载 GeoTIFF 遇到文件丢失，清除旧预览并保留已读统计', async (t) => {
  const { default: Detail } = await server.ssrLoadModule('/src/components/change/BinaryChangeResultDetail.vue')
  runtime.get = async path => {
    if (path === resultPath) return detail
    if (path === resultPath + '/preview') return new Blob(['preview'], { type: 'image/png' })
    assert.equal(path, resultPath + '/raster')
    throw {
      isAxiosError: true,
      response: { status: 409, data: new Blob([JSON.stringify({
        code: 409,
        message: '二值检测结果文件已确认丢失',
        data: { error_code: 'ARTIFACT_UNAVAILABLE', raster_status: 'missing', status: 'SUCCEEDED' },
      })]) },
    }
  }
  const { root, app } = mount(Detail, { taskId: task.task_id })
  t.after(() => app.unmount())
  await flush()
  const preview = nodes(root).find(node => node.tag === 'img').src
  const download = () => nodes(root).find(node => node.tag === 'el-button' && textOf(node).trim() === '下载 GeoTIFF')
  assert.equal(download().disabled, false)
  await download().onClick()
  await flush()
  assert.match(textOf(root), /二值检测结果文件已确认丢失.*变化占比\s+0%/)
  assert.equal(download().disabled, true)
  assert.equal(resolveObjectURL(preview), undefined)
  assert.ok(!nodes(root).some(node => node.tag === 'img'))
})

test('二值提交可选第二页的生产模型，拒绝相同记录并在同日两条记录完成后展示详情', async (t) => {
  const reports = []
  const reportStatusRequests = []
  const reportsByUnit = new Map()
  const reportFiles = new Map()
  const buildReport = (query, id, status = 'queued') => ({
    ...query, id, task_id: 100 + id, status, phase: status === 'ready' ? 'READY' : 'QUEUED',
    progress: status === 'ready' ? 100 : 0,
    expires_at: status === 'ready' ? new Date(Date.now() + 3600000).toISOString() : null,
    generated_at: status === 'ready' ? new Date().toISOString() : null,
    reason: null, size_bytes: status === 'ready' ? 500 : null, material_changes: [],
    operation: 'initial', base_export_id: null, snapshot_revision: 'original', materials_revision: null,
    can_rebuild: false,
  })
  const exports = []
  runtime.vectorQuery = query => {
    exports.push(query)
    return { ...query, id: query.format === 'gpkg' ? 81 : 82, status: 'ready',
      expires_at: new Date(Date.now() + 3600000).toISOString(), size_bytes: 500, reason: null }
  }
  runtime.vectorDownload = id => ({ url: `/api/exports/${id}/download/file/binary` })
  const [model] = modelPage.items
  const catalog = [
    ...Array.from({ length: 100 }, (_, index) => ({ ...model, id: index + 100 })),
    { ...model, id: 201, business_capabilities: [] },
    { ...model, id: 202, production_version_id: null, version: null },
    model,
  ]
  const pages = []
  runtime.get = async (path, options) => {
    if (path === taskPath) return task
    if (path === resultPath) return detail
    if (path === resultPath + '/preview') return new Blob(['preview'], { type: 'image/png' })
    if (path === '/exports/pdf' || path === '/exports/pdf/versions') {
      const { unit } = options.params
      if (path.endsWith('/versions')) reportStatusRequests.push(unit)
      const item = reportsByUnit.get(unit)
      if (item === undefined) return path.endsWith('/versions') ? [] : null
      if (item.status === 'queued') {
        const running = { ...item, status: 'running', phase: 'PREPARING_IMAGES', progress: 45 }
        reportsByUnit.set(unit, running)
        return [running]
      }
      if (item.status === 'running') {
        const ready = buildReport(options.params, item.id, 'ready')
        reportsByUnit.set(unit, ready)
        return [ready]
      }
      return [item]
    }
    if (path.startsWith('/exports/pdf/') && path.endsWith('/preview')) {
      assert.equal(options.responseType, 'blob')
      assert.equal(options.fileFormat, 'pdf')
      return new Blob([reportFiles.get(path.split('/')[3])], { type: 'application/pdf' })
    }
    assert.equal(path, '/models/list')
    const { page, pageSize } = options.params
    assert.deepEqual(options.params, { page, pageSize: 100, business: 'binary-change' })
    pages.push(page)
    return {
      items: catalog.slice((page - 1) * pageSize, page * pageSize),
      total: catalog.length, page, pageSize, can_manage: false,
    }
  }
  const submissions = []
  runtime.post = async (path, payload) => {
    if (path === '/exports/pdf') {
      reports.push(payload)
      const id = reports.length
      const item = buildReport(payload, id, id === 1 ? 'queued' : 'ready')
      reportsByUnit.set(item.unit, item)
      reportFiles.set(String(id), `binary-report-${item.unit}`)
      return { ...item, created: true }
    }
    if (path.startsWith('/exports/pdf/') && path.endsWith('/download')) {
      return { url: `/api${path}/file/saved` }
    }
    assert.equal(path, '/binary-change-tasks')
    submissions.push(payload)
    return { ...task, request_id: payload.request_id, status: 'RUNNING', finished_at: null }
  }
  const destinations = []
  runtime.push = destination => { destinations.push(destination) }
  const { root, app } = await mountPage()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const modelSelect = nodes(root).find(node => node.tag === 'el-select' && node['aria-label'] !== '显示单位')
    const modelOptions = nodes(modelSelect).filter(node => node.tag === 'el-option')
    assert.deepEqual(pages, [1, 2])
    assert.equal(modelOptions.length, 101)
    assert.equal(modelOptions.some(option => option.value === 201 || option.value === 202), false)
    const modelOption = modelOptions.find(option => option.value === 12)
    assert.equal(modelOption.label, '外部二值模型 · v1.3.2')
    modelSelect['onUpdate:modelValue'](12)
    const [before, after] = nodes(root).filter(node => node.tag === 'image-selection-table')
    const firstImage = { id: 10, image_name: '甲', capture_date: '2025-01-01', content_version: 'a'.repeat(32) }
    before.onSelect(firstImage)
    after.onSelect(firstImage)
    await flush()
    const button = () => nodes(root).find(node => node.tag === 'el-button' && textOf(node).includes('开始检测'))
    assert.equal(button().disabled, true)
    assert.match(textOf(root), /请选择两条不同的影像记录/)
    assert.deepEqual(submissions, [])
    after.onSelect({ ...firstImage, id: 11, image_name: '乙', content_version: 'b'.repeat(32) })
    await flush()
    assert.equal(button().disabled, false)
    await button().onClick()
    await flush()
    assert.equal(submissions.length, 1)
    const [{ request_id, ...payload }] = submissions
    assert.match(request_id, /^[0-9a-f-]{36}$/)
    assert.deepEqual(JSON.parse(JSON.stringify(payload)), {
      before_image_id: 10, after_image_id: 11, before_content_version: 'a'.repeat(32), after_content_version: 'b'.repeat(32),
      model_id: 12, selected_version_id: 13, selected_version: 'v1.3.2',
    })
    assert.match(textOf(root), /正在检测/)
    t.mock.timers.tick(2000)
    await flush()
    assert.doesNotMatch(textOf(root), /正在检测…/)
    assert.match(textOf(root), /检测完成，未发现变化（0 个图斑）/)
    assert.match(textOf(root), /变化面积\s+0 公顷/)
    assert.match(textOf(root), /变化占比\s+0%/)
    const unitSelect = nodes(root).find(node => node.tag === 'el-select' && node['aria-label'] === '显示单位')
    assert.ok(unitSelect, '二值当前页应提供显示单位选择')
    assert.deepEqual(nodes(unitSelect).filter(node => node.tag === 'el-option').map(node => node.value), ['ha', 'm2', 'km2'])
    for (const [unit, area, label] of [
      ['m2', '1,000,000', '平方米'], ['km2', '1', '平方公里'], ['ha', '100', '公顷'],
    ]) {
      unitSelect['onUpdate:modelValue'](unit)
      await flush()
      assert.match(textOf(root), new RegExp(`变化面积\\s+0 ${label}`))
      assert.match(textOf(root), new RegExp(`两期共同有效面积\\s+${area} ${label}`))
    }
    assert.equal(submissions.length, 1)
    const pdfButton = label => nodes(root).find(node => node.tag === 'el-button' && textOf(node).trim() === label)
    const exportButton = pdfButton('导出 PDF')
    assert.ok(exportButton, '完成后应提供 PDF 导出入口')
    exportButton.onClick()
    await flush()
    assert.match(textOf(root), /PDF 正在导出.*等待空闲的导出资源.*可以离开此页/u)
    t.mock.timers.tick(1000)
    await flush()
    assert.match(textOf(root), /PDF 正在导出.*准备图件和缩略图/u)
    assert.equal(nodes(root).find(node => node.tag === 'el-progress')?.percentage, 45)
    t.mock.timers.tick(1000)
    await flush()
    assert.deepEqual(reportStatusRequests, ['ha', 'ha', 'ha'])
    pdfButton('预览 PDF').onClick()
    await flush()
    const frame = nodes(root).find(node => node.tag === 'iframe')
    assert.ok(frame, '报告应在弹窗中预览')
    assert.equal(await resolveObjectURL(frame.src).text(), 'binary-report-ha')
    const downloads = []
    const oldDocument = globalThis.document
    globalThis.document = { createElement: () => ({
      click() { downloads.push({ url: this.href, blob: resolveObjectURL(this.href), filename: this.download }) },
    }) }
    try {
      const downloadButton = pdfButton('下载 PDF')
      assert.ok(downloadButton, '预览弹窗应提供 PDF 下载入口')
      await downloadButton.onClick()
      assert.equal(downloads[0].url, '/api/exports/pdf/1/download/file/saved')
      assert.equal(await resolveObjectURL(frame.src).text(), 'binary-report-ha')
      assert.deepEqual(reports, [{ source: 'binary_change', result_id: task.task_id, unit: 'ha' }])

      const closeButton = nodes(root).find(node => node.tag === 'el-button' && textOf(node).trim() === '关闭')
      closeButton.onClick()
      await flush()
      assert.equal(resolveObjectURL(frame.src), undefined)
      unitSelect['onUpdate:modelValue']('km2')
      await flush()
      exportButton.onClick()
      await flush()
      pdfButton('预览 PDF').onClick()
      await flush()
      const newFrame = nodes(root).find(node => node.tag === 'iframe')
      assert.equal(await resolveObjectURL(newFrame.src).text(), 'binary-report-km2')
      await pdfButton('下载 PDF').onClick()
      assert.equal(downloads[1].url, '/api/exports/pdf/2/download/file/saved')
      assert.deepEqual(reports, [
        { source: 'binary_change', result_id: task.task_id, unit: 'ha' },
        { source: 'binary_change', result_id: task.task_id, unit: 'km2' },
      ])

      const format = nodes(root).find(node => node['aria-label'] === '矢量格式')
      const vectorButton = () => nodes(root).find(node => node.tag === 'button' && textOf(node).includes('下载矢量'))
      assert.ok(format && vectorButton(), '成功结果页应提供矢量下载')
      await vectorButton().onClick()
      format.onChange({ target: { value: 'shp' } })
      await flush()
      await vectorButton().onClick()
      assert.deepEqual(exports, [
        { source: 'binary_change', result_id: task.task_id, format: 'gpkg' },
        { source: 'binary_change', result_id: task.task_id, format: 'shp' },
      ])
      assert.deepEqual(downloads.slice(2).map(record => record.url), [
        '/api/exports/81/download/file/binary', '/api/exports/82/download/file/binary',
      ])
    } finally {
      if (oldDocument === undefined) delete globalThis.document
      else globalThis.document = oldDocument
    }
    const historyButton = nodes(root).find(node => node.tag === 'el-button' && textOf(node).includes('变化历史'))
    historyButton.onClick()
    assert.deepEqual(destinations, [{ name: 'ChangeHistory', query: { mode: 'binary' } }])
  } finally { app.unmount() }
})

test('轮询发现影像无共同有效区域时提示重选，用户可更换影像后再提交', async (t) => {
  runtime.get = async (path) => {
    if (path === '/models/list') return modelPage
    assert.equal(path, taskPath)
    return {
      ...task, status: 'FAILED',
      failure: { code: 'NO_COMMON_VALID_PIXELS', message: '没有共同有效像素' },
    }
  }
  const submissions = []
  runtime.post = async (_path, payload) => {
    submissions.push(payload)
    return { ...task, request_id: payload.request_id, status: 'QUEUED', finished_at: null }
  }
  const { root, app } = await mountPage()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    nodes(root).find(node => node.tag === 'el-select' && node['aria-label'] !== '显示单位')['onUpdate:modelValue'](12)
    const [before, after] = nodes(root).filter(node => node.tag === 'image-selection-table')
    before.onSelect({ id: 10, image_name: '甲', content_version: 'a'.repeat(32) })
    after.onSelect({ id: 11, image_name: '乙', content_version: 'b'.repeat(32) })
    const button = () => nodes(root).find(node => node.tag === 'el-button' && textOf(node).includes('开始检测'))
    await nextTick()
    await button().onClick()
    await nextTick()
    assert.match(textOf(root), /正在排队，轮到后会自动开始/)
    t.mock.timers.tick(2000)
    await flush()
    assert.match(textOf(root), /没有能同时用于检测的区域.*覆盖同一地区、重叠处都有可用数据/)
    assert.equal(nodes(root).find(node => node.id === 'binary-create').disabled, false)
    after.onSelect({ id: 21, image_name: '丙', content_version: 'c'.repeat(32) })
    await nextTick()
    await button().onClick()
    assert.deepEqual(submissions.map(input => input.after_image_id), [11, 21])
    assert.doesNotMatch(textOf(root), /没有能同时用于检测的区域/)
  } finally {
    app.unmount()
  }
})

test('二值检测说明服务等待原因并自动跟进，期间只提交一次', async t => {
  const requests = []
  const steps = [
    ['QUEUED', 'WORKER_OFFLINE', /推理服务尚未启动/],
    ['QUEUED', 'QUEUED', /正在排队，轮到后会自动开始/],
    ['RUNNING', 'WORKER_UNRESPONSIVE', /推理服务暂时无响应/],
    ['RUNNING', 'VERIFYING', /正在核对原任务状态/],
    ['RUNNING', null, /正在检测/],
  ]
  let submissions = 0
  let current = 0
  runtime.post = async (_path, { request_id }) => {
    submissions += 1
    return { ...task, request_id, status: 'QUEUED', wait_reason: 'WORKER_OFFLINE', finished_at: null }
  }
  runtime.get = async path => {
    if (path === '/models/list') return modelPage
    if (path === resultPath) return detail
    if (path === resultPath + '/preview') return new Blob(['restored-preview'], { type: 'image/png' })
    requests.push(path)
    return current === steps.length ? task : {
      ...task, status: steps[current][0], wait_reason: steps[current][1], finished_at: null,
    }
  }
  const { root, app } = await mountPage()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    nodes(root).find(node => node.tag === 'el-select' && node['aria-label'] !== '显示单位')['onUpdate:modelValue'](12)
    const [before, after] = nodes(root).filter(node => node.tag === 'image-selection-table')
    before.onSelect({ id: 10, image_name: '甲', content_version: 'a'.repeat(32) })
    after.onSelect({ id: 11, image_name: '乙', content_version: 'b'.repeat(32) })
    const button = () => nodes(root).find(node => node.tag === 'el-button' && textOf(node).includes('开始检测'))
    await nextTick()
    await button().onClick()

    for (const [, , expected] of steps) {
      await flush()
      assert.match(textOf(root), expected)
      assert.equal(button().disabled, true)
      current += 1
      t.mock.timers.tick(2000)
    }

    await flush()
    assert.equal(button().disabled, false)
    assert.deepEqual(requests, steps.map(() => taskPath))
    assert.equal(submissions, 1)
  } finally { app.unmount() }
})

test('离开二值页面后停止浏览器查询，已提交的后台任务无需取消', async (t) => {
  const requests = []
  runtime.get = async (path, options) => {
    if (path === '/models/list') return modelPage
    requests.push({ path, signal: options.signal })
    return new Promise(resolve => options.signal.addEventListener('abort', () => resolve(task)))
  }
  runtime.post = async (_path, { request_id }) => ({ ...task, request_id, status: 'RUNNING', finished_at: null })
  const { root, app } = await mountPage()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  nodes(root).find(node => node.tag === 'el-select' && node['aria-label'] !== '显示单位')['onUpdate:modelValue'](12)
  const [before, after] = nodes(root).filter(node => node.tag === 'image-selection-table')
  before.onSelect({ id: 10, image_name: '甲', content_version: 'a'.repeat(32) })
  after.onSelect({ id: 11, image_name: '乙', content_version: 'b'.repeat(32) })
  await nextTick()
  const button = nodes(root).find(node => node.tag === 'el-button' && textOf(node).includes('开始检测'))
  await button.onClick()
  t.mock.timers.tick(2000)
  await flush()
  app.unmount()
  t.mock.timers.tick(6000)
  await flush()
  assert.deepEqual(requests.map(request => request.path), [taskPath])
  assert.equal(requests[0].signal.aborted, true)
})

test('二值提交断网后刷新，以原编号核对迟到的受理回执', async t => {
  const submissions = []
  const lookups = []
  let accepted = false
  runtime.get = async path => {
    if (path === '/models/list') return modelPage
    if (path === resultPath) return detail
    if (path === resultPath + '/preview') return new Blob(['preview'], { type: 'image/png' })
    assert.match(path, /^\/binary-change-tasks\/requests\//)
    const requestId = path.split('/').at(-1)
    lookups.push(requestId)
    if (accepted) return { ...task, request_id: requestId }
    throw {
      isAxiosError: true,
      response: { status: 404, data: { code: 404, data: { error_code: 'BINARY_REQUEST_UNKNOWN', request_id: requestId } } },
    }
  }
  runtime.post = async (path, input) => {
    assert.equal(path, '/binary-change-tasks')
    submissions.push(input)
    throw { isAxiosError: true, code: 'ERR_NETWORK', config: { method: 'post' } }
  }
  const { root, app } = await mountPage()
  t.after(() => { if (!accepted) app.unmount() })
  const select = nodes(root).find(node => node.tag === 'el-select' && node['aria-label'] !== '显示单位')
  select['onUpdate:modelValue'](12)
  const [before, after] = nodes(root).filter(node => node.tag === 'image-selection-table')
  before.onSelect({ id: 10, image_name: '前期保留', content_version: 'before-v1' })
  after.onSelect({ id: 11, image_name: '后期保留', content_version: 'after-v1' })
  await nextTick()
  const button = nodes(root).find(node => node.tag === 'el-button' && textOf(node).includes('开始检测'))
  await button.onClick()
  await flush()
  assert.match(textOf(root), /前期保留.*后期保留/)
  assert.match(textOf(root), /暂时无法确认.*继续查询/)
  assert.equal(button.disabled, true)
  assert.equal(submissions.length, 1)
  const [submitted] = submissions
  assert.match(submitted.request_id, /^[0-9a-f-]{36}$/)
  assert.equal(submitted.before_content_version, 'before-v1')
  assert.equal(submitted.after_content_version, 'after-v1')
  assert.equal(submitted.selected_version_id, 13)
  assert.deepEqual(lookups, [submitted.request_id])

  app.unmount()
  accepted = true
  const reloaded = await mountPage()
  t.after(() => reloaded.app.unmount())
  assert.match(textOf(reloaded.root), /前期保留.*后期保留.*检测完成/)
  assert.deepEqual(lookups, [submitted.request_id, submitted.request_id])
  assert.equal(submissions.length, 1)
})

function receiptFailure(requestId, status, code, resubmissionAllowed, message) {
  return {
    isAxiosError: true,
    response: { status, data: { code: status, message, data: {
      error_code: code, request_id: requestId, resubmission_allowed: resubmissionAllowed,
    } } },
  }
}

for (const [label, requestId] of [['缺少编号', undefined], ['编号不匹配', '93b8f8ce-7e21-4b90-bcef-d0a75c7a2653']]) {
  test(`提交回执${label}时，二值页继续核对原请求`, async t => {
    const submissions = []
    const lookups = []
    let confirmed = false
    runtime.post = async (_path, payload) => {
      submissions.push(payload)
      return { ...task, status: 'RUNNING', request_id: requestId }
    }
    runtime.get = async path => {
      if (path === '/models/list') return modelPage
      if (path === resultPath) return detail
      if (path === resultPath + '/preview') return new Blob(['preview'], { type: 'image/png' })
      const requestId = submissions[0].request_id
      assert.equal(path, `/binary-change-tasks/requests/${requestId}`)
      lookups.push(requestId)
      if (confirmed) return { ...task, request_id: requestId }
      throw receiptFailure(requestId, 404, 'BINARY_REQUEST_UNKNOWN', false, '尚未查到这次提交')
    }
    const { root, app } = await mountPage()
    t.after(() => app.unmount())
    const start = await fillDetectionForm(root)
    await start.onClick()
    await flush()
    assert.equal(start.disabled, true)
    assert.match(textOf(root), /暂时无法确认.*继续查询/)
    assert.doesNotMatch(textOf(root), /检测任务已提交/)
    assert.deepEqual(lookups, [submissions[0].request_id])

    confirmed = true
    const continueButton = nodes(root).find(node => node.tag === 'el-button' && textOf(node).includes('继续查询'))
    await continueButton.onClick()
    await flush()
    assert.match(textOf(root), /检测完成/)
    assert.deepEqual(lookups, [submissions[0].request_id, submissions[0].request_id])
    assert.equal(submissions.length, 1)
  })
}

test('只有同号明确可补交才重发一次，刷新后的永久拒绝允许重新选择', async t => {
  const submissions = []
  let result = 'waiting'
  let lookups = 0
  runtime.post = async (_path, input) => {
    submissions.push(input)
    throw { isAxiosError: true, code: 'ERR_NETWORK', config: { method: 'post' } }
  }
  runtime.get = async path => {
    if (path === '/models/list') return modelPage
    lookups++
    const requestId = path.split('/').at(-1)
    assert.equal(requestId, submissions[0].request_id)
    if (result === 'changed') {
      throw receiptFailure(requestId, 409, 'INPUT_VERSION_UNAVAILABLE', false, '原提交使用的影像已更新，请核对后新建任务')
    }
    throw receiptFailure(requestId, 409, 'BINARY_REQUEST_NOT_ACCEPTED', result === 'ready', '原提交暂未受理')
  }
  const { root, app } = await mountPage()
  const confirm = tree => nodes(tree).find(node => node.tag === 'el-button' && textOf(node).includes('继续查询'))
  const start = await fillDetectionForm(root)
  try {
    await start.onClick()
    await flush()
    assert.match(textOf(root), /原提交暂未受理.*等待条件恢复/)
    assert.equal(submissions.length, 1)
    result = 'ready'
    await confirm(root).onClick()
    await flush()
    assert.deepEqual(submissions, [submissions[0], submissions[0]])
  } finally { app.unmount() }

  const reloaded = await mountPage()
  t.after(() => reloaded.app.unmount())
  assert.equal(lookups, 3)
  assert.equal(submissions.length, 2)
  result = 'changed'
  await confirm(reloaded.root).onClick()
  await flush()
  assert.match(textOf(reloaded.root), /原提交使用的影像已更新/)
  assert.equal(confirm(reloaded.root), undefined)
  const newStart = await fillDetectionForm(reloaded.root)
  assert.equal(newStart.disabled, false)
  assert.equal(submissions.length, 2)
})

test('原版重试回执在刷新后找回，新建使用任务接口返回的当前版本', async t => {
  const oldRoute = runtime.route
  oldRoute.query = { task: '34' }
  const laterTaskId = 'fedcba9876543210fedcba9876543210'
  const earlier = { id: 10, image_name: '前期原图', content_version: 'a'.repeat(32) }
  const later = { id: 11, image_name: '后期原图', content_version: 'b'.repeat(32) }
  const currentModel = { ...task.source.model, version_id: 14, version: 'v1.4.0', threshold: 0.54 }
  const failed = {
    ...task, status: 'FAILED', personal_task_id: 34, attempt_no: 1, retry_original_allowed: true,
    original_version_status: 'RETAINED', selected_version: 'v1.3.1', current_model: currentModel,
    failure: { code: 'SAME_GRID_REQUIRED', message: '该模型要求两期影像的网格一致，请选择坐标系、像元大小、行列数和位置都一致的影像' },
    source: {
      ...task.source,
      before: { ...task.source.before, content_version: earlier.content_version },
      after: { ...task.source.after, content_version: later.content_version },
    },
  }
  const failedAgain = {
    ...failed, attempt_no: 2, failure: { code: 'DETECT_FAILED', message: '原版重试仍失败' },
    attempts: [
      { attempt_no: 1, status: 'FAILED', started_at: task.started_at, finished_at: task.finished_at, failure: failed.failure },
      { attempt_no: 2, status: 'FAILED', started_at: task.started_at, finished_at: task.finished_at,
        failure: { code: 'DETECT_FAILED', message: '原版重试仍失败' } },
    ],
  }
  const newTask = {
    ...task, task_id: laterTaskId, personal_task_id: 35, attempt_no: 1, status: 'QUEUED',
    source: { ...failed.source, model: currentModel },
  }
  const writes = []
  let retryConfirmed = false
  let models = { ...modelPage, items: [], total: 0 }
  runtime.get = async (path, options) => {
    if (path === '/models/list') return models
    if (path === '/images/10') return earlier
    if (path === '/images/11') return later
    if (path === '/tasks/34' || path === '/tasks/35') {
      const newItem = path.endsWith('/35')
      return {
        id: newItem ? 35 : 34, kind: 'binary_change', title: '前期 → 后期',
        status: newItem ? 'QUEUED' : 'FAILED', phase: newItem ? 'QUEUED' : 'FAILED', revision: 1,
        created_at: task.started_at, updated_at: task.finished_at,
        periods: null, queue_position: null, wait_reason: null, failure_reason: null,
        retry_unavailable_reason: null, legacy_unverified: false, attempts: [],
        target: { kind: 'binary_change', id: newItem ? laterTaskId : task.task_id,
          before_image_content_version: earlier.content_version, after_image_content_version: later.content_version },
      }
    }
    if (path === taskPath) {
      assert.equal(options.params.personal_task_id, 34)
      return retryConfirmed ? failedAgain : failed
    }
    if (path === `/binary-change-tasks/${laterTaskId}`) {
      assert.equal(options.params.personal_task_id, 35)
      return newTask
    }
    const requestId = writes[0].input.request_id
    assert.equal(path, `/binary-change-tasks/requests/${requestId}`)
    if (retryConfirmed) return { ...failedAgain, request_id: requestId }
    throw receiptFailure(requestId, 404, 'BINARY_REQUEST_UNKNOWN', false, '尚未查到这次提交')
  }
  runtime.post = async (path, input) => {
    writes.push({ path, input })
    if (path.endsWith('/retry')) throw { isAxiosError: true, code: 'ERR_NETWORK', config: { method: 'post' } }
    return { ...newTask, request_id: input.request_id }
  }
  const initial = await mountPage()
  const action = (tree, id) => nodes(tree).find(node => node.id === id)
  try {
    assert.match(textOf(initial.root), /前期原图.*后期原图.*v1\.3\.2.*实际判断阈值 0\.67.*选择时版本 v1\.3\.1/s)
    assert.match(textOf(initial.root), /该模型要求两期影像的网格一致.*坐标系、像元大小、行列数和位置都一致/)
    assert.match(textOf(action(initial.root, 'binary-create')), /使用当前版本 v1\.4\.0 新建/)
    assert.doesNotMatch(textOf(initial.root), /目前没有可用的二值检测模型|这个模型现在不能用于检测/)
    assert.ok(nodes(initial.root).some(node => node.tag === 'el-option' && node.label === '原模型 · v1.4.0'))
    await action(initial.root, 'binary-retry').onClick()
    await flush()
    assert.match(textOf(initial.root), /暂时无法确认.*继续查询/)
    assert.equal(writes.length, 1)
    assert.equal(writes[0].path, taskPath + '/retry')
    assert.equal(writes[0].input.personal_task_id, 34)
    assert.equal(writes[0].input.expected_attempt_no, 1)
  } finally { initial.app.unmount() }

  retryConfirmed = true
  models = modelPage
  const reloaded = await mountPage()
  t.after(() => reloaded.app.unmount())
  assert.match(textOf(reloaded.root), /原版重试仍失败.*历史尝试.*该模型要求两期影像的网格一致/s)
  assert.doesNotMatch(textOf(reloaded.root), /双时相 RGB 影像/)
  assert.equal(action(reloaded.root, 'binary-create').disabled, false)
  await action(reloaded.root, 'binary-create').onClick()
  await flush()
  assert.equal(writes.length, 2)
  assert.equal(writes[1].path, '/binary-change-tasks')
  assert.notEqual(writes[1].input.request_id, writes[0].input.request_id)
  assert.equal(writes[1].input.selected_version_id, 14)
  assert.equal(writes[1].input.before_content_version, earlier.content_version)
  assert.equal(oldRoute.query.task, '35')
  assert.match(textOf(reloaded.root), /v1\.4\.0.*实际判断阈值 0\.54/)

  runtime.route = shallowReactive({ name: 'BinaryChange', query: { task: '34' } })
  const oldTaskTab = await mountPage()
  t.after(() => oldTaskTab.app.unmount())
  assert.equal(oldTaskTab.users.endSession(oldTaskTab.users.sessionVersion), true)
  await flush()
  assert.doesNotMatch(textOf(oldTaskTab.root), /原版重试仍失败/)
  oldTaskTab.users.startSession({ token: 'new-token', userInfo: user }, oldTaskTab.users.sessionVersion)
  await flush()
  assert.match(textOf(oldTaskTab.root), /前期原图.*后期原图.*实际判断阈值 0\.67.*原版重试仍失败/s)
  assert.match(textOf(reloaded.root), /实际判断阈值 0\.54/)
  assert.equal(writes.length, 2)
})

test('后续二值执行排队和失败期间，仍可查看已保存的成功统计与原图斑文件', async t => {
  const executionId = 'fedcba9876543210fedcba9876543210'
  const running = { ...task, task_id: executionId, status: 'QUEUED', history_succeeded: true, history_task_id: task.task_id }
  const reads = []
  runtime.post = async (_path, { request_id }) => ({ ...running, request_id })
  runtime.get = async path => {
    if (path === '/models/list') return modelPage
    reads.push(path)
    if (path === resultPath) return { ...detail, status: 'RUNNING', history_succeeded: true, changed_pixels: 2, changed_area_m2: 80_000 }
    if (path === resultPath + '/preview') return new Blob(['saved'], { type: 'image/png' })
    assert.equal(path, `/binary-change-tasks/${executionId}`)
    return { ...running, status: 'FAILED', failure: { code: 'DETECT_FAILED', message: '后续执行失败' } }
  }
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { root, app } = await mountPage()
  t.after(() => app.unmount())
  const start = await fillDetectionForm(root)
  await start.onClick()
  await flush()
  assert.match(textOf(root), /正在排队.*下载 GeoTIFF.*变化面积 8 公顷/s)
  const preview = () => nodes(root).find(node => node.tag === 'img')
  const download = () => nodes(root).find(node => node.tag === 'el-button' && textOf(node).includes('下载 GeoTIFF'))
  assert.equal(await resolveObjectURL(preview().src).text(), 'saved')
  assert.equal(download().disabled, false)
  t.mock.timers.tick(2000)
  await flush()
  assert.match(textOf(root), /后续执行失败.*下载 GeoTIFF.*变化面积 8 公顷/s)
  assert.equal(await resolveObjectURL(preview().src).text(), 'saved')
  assert.equal(download().disabled, false)
  assert.deepEqual(reads, [resultPath, resultPath + '/preview', `/binary-change-tasks/${executionId}`])
})

test('二值任务 API 拒绝含路径分隔符、点路径和编码字符的任务 ID', async () => {
  const api = await server.ssrLoadModule('/src/api/change/binary.ts')
  const requests = []
  runtime.get = async path => { requests.push(path) }
  const { signal } = new AbortController()
  for (const get of [
    api.getBinaryChangeTask, api.getBinaryChangeResult, api.getBinaryChangePreview, api.getBinaryChangeRaster,
    (id, signal) => api.getBinaryChangeReport(id, 'ha', signal),
  ]) {
    for (const invalidId of ['..', '123/456', '123\\456', '%2e%2e', task.task_id + '\n']) {
      await assert.rejects(() => get(invalidId, signal), /任务编号无效.*请到“变化历史”核对结果/)
    }
  }
  assert.deepEqual(requests, [])
})

test('二值任务 API 拒绝无法用于新建任务的原模型编号', async () => {
  const { getBinaryChangeTask } = await server.ssrLoadModule('/src/api/change/binary.ts')
  const { signal } = new AbortController()
  for (const id of [undefined, 0, -1, '12', Number.MAX_SAFE_INTEGER + 1]) {
    runtime.get = async () => ({
      ...task, source: { ...task.source, model: { ...task.source.model, id } },
      current_model: { ...task.source.model, id, version_id: 14, version: 'v1.4.0' },
    })
    await assert.rejects(() => getBinaryChangeTask(task.task_id, signal), /暂时无法读取二值检测任务/)
  }
})
