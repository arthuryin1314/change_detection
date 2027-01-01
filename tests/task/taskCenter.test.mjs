/* eslint vue/one-component-per-file: "off" -- Element Plus adapters for the in-memory renderer. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import { createPinia, setActivePinia } from 'pinia'
import { h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { setImmediate, setTimeout as delay } from 'node:timers/promises'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'

const http = { get: null, post: null }
globalThis.__taskCenterHttp = http
const server = await createTestServer({
  plugins: [{
    name: 'task-center-http-test',
    enforce: 'pre',
    load(id) {
      if (id.endsWith('/utils/http/request.ts')) return 'export default globalThis.__taskCenterHttp'
      if (id.endsWith('.vue')) return compileTestComponent(id, 'task-center-test')
    },
  }],
})

test('正在查看的任务每轮自动跟进真实阶段，并保留真实队列反馈', async () => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const pinia = createPinia()
  setActivePinia(pinia)
  const users = useUsersStore()
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  let calls = 0
  http.get = async (url, options) => {
    assert.equal(url, '/tasks')
    assert.equal(options.params.status, 'active')
    const item = calls++ === 0
      ? { ...row(1, 'QUEUED', 'QUEUED'), wait_reason: 'QUEUED', queue_position: 2, periods: {
        before: { status: 'SUCCEEDED', source: 'REUSED', task_status: 'SUCCEEDED', queue_position: null },
        after: { status: 'PENDING', source: null, task_status: 'QUEUED', queue_position: 2 },
      } }
      : { ...row(2, 'COMPUTING_MATRIX'), periods: {
        before: { status: 'SUCCEEDED', source: 'REUSED', task_status: 'SUCCEEDED', queue_position: null },
        after: { status: 'SUCCEEDED', source: 'CREATED', task_status: 'SUCCEEDED', queue_position: null },
      } }
    return { items: [item], total: 1, active_count: 1 }
  }
  const root = { children: [] }
  const app = renderer.createApp(TaskList, { compact: true }).use(pinia)
  app.component('ElPagination', { render: () => null })
  app.component('ElSteps', { render: () => null })
  app.component('ElStep', { render: () => null })
  app.component('ElButton', { render: () => null })
  app.component('ElDialog', { render: () => null })
  const textOf = node => (node.text || '') + (node.children || []).map(textOf).join('')
  app.mount(root)
  try {
    await setImmediate()
    await nextTick()
    assert.match(textOf(root), /排队第 2 位/)
    assert.match(textOf(root), /前期影像.*复用.*后期影像.*排队第 2 位/)
    await delay(1800)
    assert.match(textOf(root), /正在计算变化矩阵/)
    assert.match(textOf(root), /后期影像.*分类结果已就绪/)
    assert.doesNotMatch(textOf(root), /排队第 2 位|%/)
  } finally {
    app.unmount()
  }
})
test.after(async () => {
  await server.close()
  delete globalThis.__taskCenterHttp
})

const row = (revision, phase, status = 'RUNNING') => ({
  id: 34, kind: 'classification_change', title: '南通 2023 → 2024', status, phase, revision,
  created_at: '2026-12-27T08:00:00Z', updated_at: '2026-12-27T08:01:00Z',
  periods: null, queue_position: null, wait_reason: null, target: null,
  failure_reason: null, retry_unavailable_reason: null, legacy_unverified: false,
})

test('任务中心的分类 ZIP 显示实际压缩百分比', async t => {
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  http.get = async url => {
    assert.equal(url, '/tasks')
    return { items: [{
      ...row(1, 'COMPRESSING'), kind: 'change_zip', title: '地物分类对比 · ZIP 打包',
      target: { kind: 'change_zip', id: '53', result_id: '178' },
      zip_item: { id: 53, result_id: '178', status: 'running', progress: 62, expires_at: null, size_bytes: null, reason: null },
    }], total: 1, active_count: 1 }
  }
  const root = { children: [] }
  const app = renderer.createApp(TaskList, { compact: true }).use(pinia)
  for (const name of ['ElPagination', 'ElButton', 'ElDialog']) app.component(name, { render: () => null })
  app.mount(root)
  t.after(() => app.unmount())
  await setImmediate()
  await nextTick()
  const nodes = node => [node, ...(node.children ?? []).flatMap(nodes)]
  const progress = nodes(root).find(node => node.tag === 'progress')
  assert.equal(progress?.['aria-label'], 'ZIP 压缩进度')
  assert.equal(progress.value, 62)
})

test('矢量失败消息保留原任务原因，并将新成品标为最新一次导出', async t => {
  const { default: TaskDetail } = await server.ssrLoadModule('/src/components/task/TaskDetailDialog.vue')
  const title = '地物识别 · 矢量导出 · 样例 · GeoPackage'
  const reason = '缺少原始结果栅格，无法导出矢量。'
  const result = { id: 53, source: 'identification', result_id: 'saved-result', format: 'gpkg',
    status: 'failed', expires_at: null, size_bytes: null, reason }
  const latest = { ...result, id: 54, status: 'ready', expires_at: new Date(Date.now() + 3600000).toISOString(),
    size_bytes: 512, reason: null }
  http.get = async url => {
    if (url === '/tasks/34') return {
      ...row(1, 'FAILED', 'FAILED'), kind: 'vector_export', title, export_item: result, failure_reason: reason, attempts: [],
    }
    assert.equal(url, '/exports/vector')
    return latest
  }
  http.post = () => assert.fail('打开历史消息不能触发提交或领取')
  const message = { id: 1, operation_type: 'vector_export', outcome: 'failed', title, reason, created_at: row().created_at, read_at: null }
  const root = { children: [] }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] })
  await router.push('/')
  const app = renderer.createApp(TaskDetail, { id: 34, message }).use(createPinia()).use(router)
  for (const name of ['ElDialog', 'ElButton']) {
    app.component(name, { setup(_, { attrs, slots }) {
      return () => h(name, attrs, [...(slots.default?.() ?? []), ...(slots.footer?.() ?? [])])
    } })
  }
  app.mount(root)
  t.after(() => app.unmount())
  await setImmediate()
  await nextTick()

  const nodes = node => [node, ...(node.children ?? []).flatMap(nodes)]
  const content = nodes(root).map(node => node.text ?? '').join('')
  assert.equal(nodes(root).find(node => node.tag === 'ElDialog').title, title)
  assert.ok(!content.includes(title))
  assert.equal(content.split(reason).length - 1, 1)
  assert.match(content, /原导出任务.*生成失败/)
  assert.match(content, /最新一次导出.*下载矢量/)
  assert.doesNotMatch(content, /重试导出/)
})

test('打开失败的 ZIP 任务，保留原失败原因并标明最新一次的压缩进度', async t => {
  const { default: TaskDetail } = await server.ssrLoadModule('/src/components/task/TaskDetailDialog.vue')
  const reason = '写入成品时磁盘空间不足。'
  const original = { id: 53, result_id: '178', status: 'failed', progress: 75, expires_at: null, size_bytes: null, reason }
  const latest = { ...original, id: 54, status: 'running', progress: 42, reason: null }
  const title = '分类对比 ZIP 打包 · 成果 #178'
  http.get = async url => {
    if (url === '/tasks/34') return {
      ...row(1, 'FAILED', 'FAILED'), kind: 'change_zip', title, zip_item: original, failure_reason: reason, attempts: [],
      target: { kind: 'change_zip', id: '53', result_id: '178' },
    }
    assert.equal(url, '/exports/change-zip')
    return latest
  }
  http.post = () => assert.fail('打开旧 ZIP 任务不自动重打或领取')
  const root = { children: [] }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] })
  await router.push('/')
  const app = renderer.createApp(TaskDetail, { id: 34, message: null }).use(createPinia()).use(router)
  for (const name of ['ElDialog', 'ElButton']) {
    app.component(name, { setup(_, { attrs, slots }) {
      return () => h(name, attrs, [...(slots.default?.() ?? []), ...(slots.footer?.() ?? [])])
    } })
  }
  app.mount(root)
  t.after(() => app.unmount())
  await setImmediate()
  await nextTick()

  const nodes = node => [node, ...(node.children ?? []).flatMap(nodes)]
  const content = nodes(root).map(node => node.text ?? '').join('')
  assert.match(content, /原打包任务.*ZIP 打包失败.*写入成品时磁盘空间不足/)
  assert.match(content, /最新一次打包.*正在压缩 ZIP.*42%/)
  assert.equal(nodes(root).find(node => node.tag === 'progress')?.value, 42)
})

test('从任务中心或成功消息打开 PDF，读取已保存报告和资料差异', async t => {
  const { default: TaskDetail } = await server.ssrLoadModule('/src/components/task/TaskDetailDialog.vue')
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { taskProgress } = await server.ssrLoadModule('/src/utils/task/display.ts')
  const title = '地物分类对比 · PDF 报告 · 样例 · 公顷'
  const report = {
    id: 53, task_id: 34, source: 'classification_change', result_id: '178', unit: 'ha',
    status: 'ready', phase: 'READY', progress: 100, reason: null, size_bytes: 512,
    expires_at: new Date(Date.now() + 3600000).toISOString(), generated_at: new Date().toISOString(),
    material_changes: [{ period: 'before', field: 'name', label: '影像名称', before: '原名称', after: '新名称' }],
    operation: 'initial', base_export_id: null, snapshot_revision: 'original', materials_revision: 'updated',
    can_rebuild: false,
  }
  const task = {
    ...row(1, 'READY', 'SUCCEEDED'), kind: 'pdf_report', title, report_item: report, attempts: [],
    target: { kind: 'pdf_report', id: '53', result_id: '178' },
  }
  const pendingTask = {
    ...task, status: 'RUNNING', phase: 'RENDERING_PDF',
    report_item: { ...report, status: 'running', phase: 'RENDERING_PDF', progress: 80 },
  }
  assert.match(taskProgress(pendingTask).message, /PDF 正在导出.*排版生成 PDF.*80%/)
  const reads = []
  http.get = async url => {
    reads.push(url)
    if (url === '/tasks/34') return task
    if (url === '/exports/pdf/versions') return [report]
    assert.equal(url, '/exports/pdf/53')
    return report
  }
  http.post = () => assert.fail('打开 PDF 消息不能自动生成报告')
  const message = { id: 1, operation_type: 'pdf_report', outcome: 'success', title, reason: null,
    created_at: row().created_at, read_at: null }
  const root = { children: [] }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] })
  await router.push('/')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'pdf-user', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  const app = renderer.createApp(TaskDetail, { id: 34, message }).use(pinia).use(router)
  for (const name of ['ElDialog', 'ElButton', 'ElSelect', 'ElOption', 'ElAlert', 'ElProgress']) {
    app.component(name, { setup(_, { attrs, slots }) {
      return () => h(name, attrs, [...(slots.default?.() ?? []), ...(slots.footer?.() ?? [])])
    } })
  }
  app.mount(root)
  t.after(() => app.unmount())
  await setImmediate()
  await nextTick()

  const nodes = node => [node, ...(node.children ?? []).flatMap(nodes)]
  const content = nodes(root).map(node => node.text ?? '').join('')
  assert.deepEqual(reads, ['/tasks/34', '/exports/pdf/53', '/exports/pdf/versions'])
  assert.match(content, /生成时间.*到期时间.*影像资料已修改.*原名称.*新名称/)
  assert.match(content, /预览 PDF.*下载 PDF/)
  assert.doesNotMatch(content, /重试原任务|重新导出 PDF/)
})

test('打开二值修复消息先查询当前状态，历史已删除时收回跳转入口', async t => {
  const { default: TaskDetail } = await server.ssrLoadModule('/src/components/task/TaskDetailDialog.vue')
  const result = '0123456789abcdef0123456789abcdef'
  const title = '二值检测成果修复失败'
  const reason = '修复文件和原文件校验结果不一致。'
  const message = { id: 1, operation_type: 'binary_repair', outcome: 'failed', title, reason,
    created_at: row().created_at, read_at: null }
  const target = { kind: 'binary_repair', id: result, result_id: result, history_available: true }
  const tasks = []
  let historyAvailable = true
  http.get = async url => {
    assert.equal(url, '/tasks/34')
    tasks.push(url)
    return { ...row(tasks.length, 'FAILED', 'FAILED'), kind: 'binary_repair', title, failure_reason: reason,
      attempts: [], target: { ...target, history_available: historyAvailable } }
  }
  http.post = () => assert.fail('打开修复消息不能再次提交')
  const root = { children: [] }
  const routes = [
    { path: '/', component: { render: () => null } },
    { path: '/change-history', name: 'ChangeHistory', component: { render: () => null } },
  ]
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push('/')
  const app = renderer.createApp(TaskDetail, { id: 34, message }).use(createPinia()).use(router)
  for (const name of ['ElDialog', 'ElButton', 'ElSteps', 'ElStep']) {
    app.component(name, { setup(_, { attrs, slots }) {
      return () => h(name, attrs, [...(slots.default?.() ?? []), ...(slots.footer?.() ?? [])])
    } })
  }
  app.mount(root)
  t.after(() => app.unmount())
  await setImmediate()
  await nextTick()

  const nodes = node => [node, ...(node.children ?? []).flatMap(nodes)]
  const textOf = node => nodes(node).map(child => child.text ?? '').join('')
  const button = label => nodes(root).find(node => node.tag === 'ElButton' && textOf(node).trim() === label)
  assert.equal(tasks.length, 1)
  assert.match(textOf(root), /修复文件和原文件校验结果不一致/)
  assert.doesNotMatch(textOf(root), /重试原任务/)
  await button('查看已保存结果').onClick()
  assert.equal(router.currentRoute.value.name, 'ChangeHistory')
  assert.equal(router.currentRoute.value.query.resultId, `binary:${result}`)

  historyAvailable = false
  await button('立即查询').onClick()
  await nextTick()
  assert.equal(button('查看已保存结果'), undefined)
  assert.match(textOf(root), /原结果已不可查看/)
})

test('Worker 重启核对二值修复状态时，不沿用上次的推理阶段', async () => {
  const { taskProgress } = await server.ssrLoadModule('/src/utils/task/display.ts')
  const task = { ...row(1, 'INFERENCING'), kind: 'binary_repair', wait_reason: 'VERIFYING' }
  assert.equal(taskProgress(task).message, '正在核对修复进度')
})

test('二值任务在列表、抽屉和详情使用三步进度，详情保留已知的失败阶段并可回到原检测', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const { default: TaskDetail } = await server.ssrLoadModule('/src/components/task/TaskDetailDialog.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  let binary = {
    ...row(1, 'RECOVERING'), kind: 'binary_change', wait_reason: 'VERIFYING',
    target: { kind: 'binary_change', id: '0123456789abcdef0123456789abcdef' },
  }
  const identification = { ...row(2, 'INFERENCING'), kind: 'identification', id: 35 }
  http.get = async url => {
    if (url === '/tasks/34') return { ...binary, attempts: [] }
    assert.equal(url, '/tasks')
    return { items: [binary, identification], total: 2, active_count: 2 }
  }
  const routes = [
    { path: '/', component: { render: () => null } },
    { path: '/binary-change', name: 'BinaryChange', component: { render: () => null } },
  ]
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push('/')
  const root = { children: [] }
  const app = renderer.createApp({
    render: () => h('main', [h(TaskList), h(TaskList, { compact: true }), h(TaskDetail, { id: 34, message: null })]),
  }).use(pinia).use(router)
  for (const name of ['ElButton', 'ElDialog', 'ElPagination', 'ElSteps', 'ElStep']) {
    app.component(name, { setup(_, { attrs, slots }) {
      return () => h(name, attrs, [...(slots.default?.() ?? []), ...(slots.footer?.() ?? [])])
    } })
  }
  const nodes = node => [node, ...(node.children ?? []).flatMap(nodes)]
  const textOf = node => nodes(node).map(child => child.text ?? '').join('')
  app.mount(root)
  t.after(() => app.unmount())
  await setImmediate()
  await nextTick()

  const rows = nodes(root).filter(node => node.tag === 'button' && node.class === 'task-row')
  assert.equal(rows.length, 4)
  for (const [index, taskRow] of rows.entries()) {
    const track = nodes(taskRow).find(node => node.class === 'phase-track')
    const segments = track.children.filter(node => node.tag === 'span')
    const isBinary = index % 2 === 0
    assert.equal(segments.length, isBinary ? 3 : 4)
    assert.equal(segments.findIndex(node => node.class === 'phase-current'), isBinary ? 1 : 2)
    if (isBinary) assert.match(textOf(taskRow), /正在核对原任务状态/)
  }
  const steps = () => nodes(root).find(node => node.tag === 'ElSteps')
  assert.equal(steps().active, 1)
  assert.deepEqual(nodes(steps()).filter(node => node.tag === 'ElStep').map(node => node.title), ['排队', '正在检测', '完成'])

  binary = { ...binary, revision: 2, status: 'FAILED', phase: 'INFERENCING', wait_reason: null, failure_reason: '无法读取所选影像' }
  const query = nodes(root).find(node => node.tag === 'ElButton' && textOf(node).includes('立即查询'))
  await query.onClick()
  await nextTick()
  assert.equal(steps().active, 1)
  assert.equal(nodes(steps()).find(node => node.tag === 'ElStep' && node.title === '正在检测').status, 'error')
  assert.match(textOf(root), /无法读取所选影像/)

  binary = { ...binary, revision: 3, phase: 'FAILED' }
  await query.onClick()
  await nextTick()
  assert.equal(steps().active, -1)
  await nodes(root).find(node => node.tag === 'ElButton' && textOf(node).includes('回到原任务')).onClick()
  assert.equal(router.currentRoute.value.name, 'BinaryChange')
  assert.equal(router.currentRoute.value.query.task, '34')
})

test('分类任务详情说明原版停用并保留当前版本新建入口，打开时只查询', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskDetail } = await server.ssrLoadModule('/src/components/task/TaskDetailDialog.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  const offline = '原任务使用的模型版本已停用'
  const target = {
    kind: 'classification_change', id: 'attempt-uuid', model_id: 10,
    model_name: '地物模型', model_version: '1.0.1', selected_model_version: '1.0.0',
    model: { id: 10, name: '地物模型', version_id: 1, version: '1.0.1', status: 'OFFLINE' },
    current_model: { id: 10, name: '地物模型', version_id: 2, version: '1.0.2', status: 'CURRENT' },
  }
  const requests = []
  http.get = async url => {
    requests.push(url)
    return { ...row(1, 'FAILED', 'FAILED'), target, attempts: [], retry_unavailable_reason: offline, input_unavailable_reason: null }
  }
  http.post = async () => assert.fail('opening the action must not submit it')
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { render: () => null } },
      { path: '/change', name: 'Change', component: { render: () => null } },
    ],
  })
  await router.push('/')
  const root = { children: [] }
  const app = renderer.createApp(TaskDetail, { id: 34, message: null }).use(pinia).use(router)
  for (const name of ['ElButton', 'ElDialog', 'ElSteps', 'ElStep']) {
    app.component(name, { setup(_, { attrs, slots }) {
      return () => h(name, attrs, slots.footer === undefined ? slots.default?.() : [
        h('div', slots.default?.()),
        h('footer', slots.footer()),
      ])
    } })
  }
  const nodes = node => [node, ...(node.children ?? []).flatMap(nodes)]
  const textOf = node => nodes(node).map(child => child.text ?? '').join('')
  app.mount(root)
  t.after(() => app.unmount())
  await setImmediate()
  await nextTick()

  assert.match(textOf(root), /地物模型 · 1\.0\.1.*原版本已停用.*选择时版本为 1\.0\.0/s)
  const buttons = nodes(root).filter(node => node.tag === 'ElButton')
  assert.equal(buttons.find(node => textOf(node).includes('重试原任务')).disabled, true)
  const create = buttons.find(node => textOf(node).includes('1.0.2'))
  assert.equal(create.disabled, false)
  await create.onClick()
  assert.equal(router.currentRoute.value.name, 'Change')
  assert.equal(router.currentRoute.value.query.task, '34')
  assert.equal(router.currentRoute.value.hash, '#classification-create')
  assert.deepEqual(requests, ['/tasks/34'])
})

test('部分完成消息能打开原分类历史，任务失权后撤掉入口', async t => {
  const { default: TaskDetail } = await server.ssrLoadModule('/src/components/task/TaskDetailDialog.vue')
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', component: { render: () => null } },
    { name: 'ChangeHistory', path: '/change/history', component: { render: () => null } },
  ] })
  await router.push('/')
  let readable = true
  http.get = async url => {
    assert.equal(url, '/tasks/34')
    if (!readable) throw new AxiosError('Forbidden', undefined, undefined, undefined, { status: 403 })
    const task = row(1, 'COMPLETED', 'SUCCEEDED')
    return {
      ...task,
      target: {
        kind: 'classification_change', id: 'attempt-uuid', result_id: '92', history_available: true,
        mapping_status: 'FAILED', mapping_attempt_id: '7d042cd5-0913-414e-901f-c16beb00fc85',
        mapping_can_stop: false, mapping_can_regenerate: true, mapping_stage: null,
        mapping_message: '缺少变化后分类栅格。',
      },
      attempts: [{ number: 1, status: 'PARTIAL', started_at: task.created_at, finished_at: task.updated_at, failure_reason: null }],
    }
  }
  http.post = () => assert.fail('打开部分完成消息无需自动提交')
  const message = {
    id: 1, outcome: 'partial', title: '地物分类对比部分完成', reason: null, created_at: row().created_at, read_at: null,
  }
  const root = { children: [] }
  const app = renderer.createApp(TaskDetail, { id: 34, message }).use(createPinia()).use(router)
  for (const name of ['ElButton', 'ElDialog', 'ElSteps', 'ElStep']) {
    app.component(name, { setup(_, { attrs, slots }) {
      return () => h(name, attrs, [...(slots.default?.() ?? []), ...(slots.footer?.() ?? [])])
    } })
  }
  const nodes = node => [node, ...(node.children ?? []).flatMap(nodes)]
  const textOf = node => nodes(node).map(child => child.text ?? '').join('')
  app.mount(root)
  t.after(() => app.unmount())
  await setImmediate()
  await nextTick()
  assert.match(textOf(root), /变化面积表已保存，制图失败，待补图/)
  assert.match(textOf(root), /缺少变化后分类栅格/)
  assert.ok(nodes(root).some(node => node.tag === 'ElButton' && textOf(node).trim() === '重新生成转移图'))
  assert.match(textOf(root), /第 1 次 · 部分完成/)
  const history = () => nodes(root).find(node => node.tag === 'a' && textOf(node).includes('查看已保存的变化面积表'))
  assert.equal(history()?.href, '/change/history?mode=classification&resultId=92')
  assert.doesNotMatch(textOf(root), /重试原任务/)

  readable = false
  nodes(root).find(node => node.tag === 'ElButton' && textOf(node).includes('立即查询')).onClick()
  await setImmediate()
  await nextTick()
  assert.equal(history(), undefined)
  assert.match(textOf(root), /任务已不可查看/)
})

test('旧二值消息打开当前任务详情，显示原阈值和失败历史并可进入明确操作', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskDetail } = await server.ssrLoadModule('/src/components/task/TaskDetailDialog.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  const target = {
    kind: 'binary_change', id: '0123456789abcdef0123456789abcdef', threshold: 0.61,
    model: { id: 10, name: '二值模型', version_id: 1, version: '1.0.1', status: 'RETAINED' },
    current_model: { id: 10, name: '二值模型', version_id: 2, version: '1.0.2', status: 'CURRENT' },
    selected_model_version: '1.0.0',
  }
  http.get = async url => {
    assert.equal(url, '/tasks/34')
    return {
      ...row(2, 'FAILED', 'FAILED'), kind: 'binary_change', target, failure_reason: '最近一次检测失败',
      attempts: [{ number: 1, status: 'FAILED', started_at: row().created_at, finished_at: row().updated_at, failure_reason: '首次检测失败' }],
    }
  }
  http.post = async () => assert.fail('进入原版重试页面时不能自动提交')
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { render: () => null } },
      { path: '/binary-change', name: 'BinaryChange', component: { render: () => null } },
    ],
  })
  await router.push('/')
  const root = { children: [] }
  const message = { title: '原检测消息', reason: '当时的结果', created_at: row().created_at }
  const app = renderer.createApp(TaskDetail, { id: 34, message }).use(pinia).use(router)
  for (const name of ['ElButton', 'ElDialog', 'ElSteps', 'ElStep']) {
    app.component(name, { setup(_, { attrs, slots }) {
      return () => h(name, attrs, slots.footer === undefined ? slots.default?.() : [
        h('div', slots.default?.()),
        h('footer', slots.footer()),
      ])
    } })
  }
  const nodes = node => [node, ...(node.children ?? []).flatMap(nodes)]
  const textOf = node => nodes(node).map(child => child.text ?? '').join('')
  app.mount(root)
  t.after(() => app.unmount())
  await setImmediate()
  await nextTick()

  assert.match(textOf(root), /当时的结果.*二值模型 · 1\.0\.1.*阈值 0\.61.*选择时版本为 1\.0\.0.*最近一次检测失败.*首次检测失败/s)
  const buttons = nodes(root).filter(node => node.tag === 'ElButton')
  const retry = buttons.find(node => textOf(node).includes('重试原任务'))
  const create = buttons.find(node => textOf(node).includes('1.0.2'))
  assert.equal(retry.disabled, false)
  assert.equal(create.disabled, false)
  await retry.onClick()
  assert.equal(router.currentRoute.value.query.task, '34')
  assert.equal(router.currentRoute.value.hash, '#binary-retry')
  await create.onClick()
  assert.equal(router.currentRoute.value.query.task, '34')
  assert.equal(router.currentRoute.value.hash, '#binary-create')
})

test('列表迟到的阶段不能覆盖立即查询取得的较新阶段，账号切换后则清除并隔离两者', async () => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { useTaskCenterStore } = await server.ssrLoadModule('/src/stores/taskCenter.ts')
  setActivePinia(createPinia())
  const users = useUsersStore()
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  const center = useTaskCenterStore()
  let respond
  http.get = async (url, options) => {
    if (url === '/tasks/34') return { ...row(8, 'COMPUTING_MATRIX'), attempts: [] }
    assert.equal(url, '/tasks')
    assert.deepEqual(options.params, { page: 1, limit: 20, status: 'active' })
    return new Promise(resolve => { respond = resolve })
  }
  const list = center.loadPage({ page: 1, limit: 20, status: 'active' })
  await center.loadDetail(34)
  respond({ items: [row(6, 'ENSURING_AFTER')], total: 1, active_count: 1 })
  assert.deepEqual(await list, { ids: [34], total: 1 })
  assert.equal(center.task(34).phase, 'COMPUTING_MATRIX')

  const previousAccount = center.loadPage({ page: 1, limit: 20, status: 'active' })
  users.startSession({ token: 'two', userInfo: { id: 4, username: '乙', is_admin: false } }, users.sessionVersion)
  respond({ items: [row(9, 'SUCCEEDED', 'SUCCEEDED')], total: 1, active_count: 0 })
  assert.equal(await previousAccount, null)
  assert.equal(center.task(34), undefined)
})

test('详情保留本次失败的原件检查，即使随后刷新的列表没有该项检查结果', async () => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { useTaskCenterStore } = await server.ssrLoadModule('/src/stores/taskCenter.ts')
  const { default: TaskDetail } = await server.ssrLoadModule('/src/components/task/TaskDetailDialog.vue')
  const pinia = createPinia()
  setActivePinia(pinia)
  const users = useUsersStore()
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  const center = useTaskCenterStore()
  const failed = { ...row(6, 'FAILED', 'FAILED'), failure_reason: '最新一次分类失败' }
  http.get = async url => url === '/tasks/34'
    ? { ...failed, retry_unavailable_reason: '原图文件缺失，无法使用原参数重试', attempts: [
      { number: 1, status: 'FAILED', started_at: failed.created_at, finished_at: failed.updated_at, failure_reason: '旧失败原因' },
    ] }
    : { items: [{ ...failed, revision: 7 }], total: 1, active_count: 0 }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] })
  await router.push('/')
  const root = { children: [] }
  const app = renderer.createApp(TaskDetail, { id: 34, message: null }).use(pinia).use(router)
  app.component('ElDialog', { setup(_, { slots }) { return () => h('section', slots.default()) } })
  const unusedPart = { render: () => null }
  app.component('ElSteps', unusedPart)
  app.component('ElStep', unusedPart)
  app.component('ElButton', unusedPart)
  const textOf = node => (node.text || '') + (node.children || []).map(textOf).join('')
  app.mount(root)
  try {
    await setImmediate()
    assert.match(textOf(root), /原图文件缺失.*旧失败原因/)
    await center.loadPage({ page: 1, limit: 20 })
    await nextTick()
    assert.match(textOf(root), /原图文件缺失.*旧失败原因/)
  } finally {
    app.unmount()
  }
})

test('连续查询错误后拉长请求间隔，服务可用时自动显示真实阶段', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const pinia = createPinia()
  setActivePinia(pinia)
  const users = useUsersStore()
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  let calls = 0
  http.get = async () => {
    if (++calls < 3) throw new Error('暂时无法查询任务')
    return { items: [row(1, 'COMPUTING_MATRIX')], total: 1, active_count: 1 }
  }
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const root = { children: [] }
  const app = renderer.createApp(TaskList, { compact: true }).use(pinia)
  const unusedPart = { render: () => null }
  app.component('ElPagination', unusedPart)
  app.component('ElSteps', unusedPart)
  app.component('ElStep', unusedPart)
  app.component('ElButton', unusedPart)
  app.component('ElDialog', unusedPart)
  const textOf = node => (node.text || '') + (node.children || []).map(textOf).join('')
  app.mount(root)
  try {
    await setImmediate()
    assert.equal(calls, 1)
    t.mock.timers.tick(1500)
    await setImmediate()
    assert.equal(calls, 1)
    t.mock.timers.tick(1500)
    await setImmediate()
    assert.equal(calls, 2)
    t.mock.timers.tick(4500)
    await setImmediate()
    assert.equal(calls, 2)
    t.mock.timers.tick(1500)
    await setImmediate()
    assert.equal(calls, 3)
    assert.match(textOf(root), /正在计算变化矩阵/)
  } finally {
    app.unmount()
    t.mock.timers.reset()
  }
})

function mountTaskView(component, props, pinia, router) {
  const root = { children: [] }
  const app = renderer.createApp(component, props).use(pinia)
  if (router) app.use(router)
  for (const name of ['ElButton', 'ElDialog', 'ElPagination', 'ElSteps', 'ElStep']) {
    app.component(name, { setup(_, { attrs, slots }) {
      return () => h(name, attrs, [...(slots.default?.() ?? []), ...(slots.footer?.() ?? [])])
    } })
  }
  const nodes = node => [node, ...(node.children ?? []).flatMap(nodes)]
  const text = (node = root) => nodes(node).map(child => child.text ?? '').join('')
  const button = (label, position = 0) => nodes(root).filter(node =>
    ['button', 'ElButton'].includes(node.tag) && text(node).trim() === label,
  )[position]
  app.mount(root)
  return { app, button, text, find: tag => nodes(root).find(node => node.tag === tag) }
}

test('列表仅允许取消服务端标为可取消的任务，确认后保留其记录与其它任务', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  let queued = { ...row(1, 'QUEUED', 'QUEUED'), title: '2023 对 2024', can_cancel: true, current_attempt_no: 1 }
  const shared = { ...row(1, 'QUEUED', 'QUEUED'), id: 35, title: '2024 对 2025', can_cancel: false }
  http.get = async url => {
    assert.equal(url, '/tasks')
    return { items: [queued, shared], total: 2, active_count: queued.can_cancel ? 2 : 1 }
  }
  const posts = []
  http.post = async (url, body) => {
    posts.push([url, body])
    queued = { ...queued, status: 'CANCELLED', phase: 'CANCELLED', revision: 2, can_cancel: false }
    return null
  }
  const { app, button, text } = mountTaskView(TaskList, {}, pinia)
  t.after(() => app.unmount())
  await setImmediate()

  assert.equal(button('取消排队', 1), undefined)
  await button('取消排队').onClick()
  await nextTick()
  assert.match(text(), /仅取消本项任务.*其他任务仍需要的计算会继续/)
  assert.deepEqual(posts, [])
  await button('确认取消').onClick()
  await setImmediate()
  assert.deepEqual(posts, [['/tasks/34/cancel', { expected_attempt_no: 1 }]])
  assert.match(text(), /2023 对 2024.*已取消.*2024 对 2025.*排队中/)
  assert.equal(button('取消排队'), undefined)
  assert.ok(button('移除已取消记录'))
})

test('较旧的取消确认遇到并发开跑后刷新状态，保留提示而且没有停止请求', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  let item = { ...row(1, 'QUEUED', 'QUEUED'), can_cancel: true, current_attempt_no: 1 }
  http.get = async () => ({ items: [item], total: 1, active_count: 1 })
  const posts = []
  http.post = async (path, body) => {
    posts.push([path, body])
    item = { ...item, status: 'RUNNING', phase: 'INFERENCING', revision: 2, can_cancel: false, current_attempt_no: 2 }
    throw Object.assign(new AxiosError('Conflict'), { response: { status: 409,
      data: { code: 409, data: { error_code: 'TASK_NOT_CANCELLABLE' } } } })
  }
  const { app, button, text } = mountTaskView(TaskList, {}, pinia)
  t.after(() => app.unmount())
  await setImmediate()
  await button('取消排队').onClick()
  await nextTick()
  await button('确认取消').onClick()
  await setImmediate()

  assert.match(text(), /进行中.*任务进度已变化.*已开始的任务需要另行确认停止/)
  assert.deepEqual(posts, [['/tasks/34/cancel', { expected_attempt_no: 1 }]])
  assert.equal(button('取消排队'), undefined)
  assert.equal(button('确认取消'), undefined)
})

test('分类对比停止前说明保留的一期，服务端确认停止后才可移除', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  let task = {
    ...row(1, 'INFERENCING'), title: '2023 对 2024', can_stop: true, current_attempt_no: 1,
    periods: { before: { status: 'SUCCEEDED' }, after: { status: 'PROCESSING', task_status: 'RUNNING' } },
  }
  const freshDetail = Promise.withResolvers()
  let detailReads = 0
  http.get = async path => {
    if (path === '/tasks/34') {
      detailReads++
      return detailReads === 1 ? freshDetail.promise : { ...task, attempts: [] }
    }
    return { items: [task], total: 1, active_count: task.status === 'STOPPED' ? 0 : 1 }
  }
  const posts = []
  http.post = async (path, body) => {
    posts.push([path, body])
    task = { ...task, status: 'STOPPING', phase: 'STOPPING', revision: 2, can_stop: false }
    return { ...task, attempts: [] }
  }
  t.mock.timers.enable({ apis: ['setInterval'] })
  const { app, button, text } = mountTaskView(TaskList, {}, pinia)
  t.after(() => { app.unmount(); t.mock.timers.reset() })
  await setImmediate()

  await button('停止任务').onClick()
  await nextTick()
  assert.match(text(), /正在核对.*最新进度/)
  assert.equal(button('确认停止'), undefined)
  freshDetail.resolve({ ...task, attempts: [] })
  await setImmediate()
  assert.match(text(), /保留.*前期影像/)
  assert.match(text(), /停止.*后期影像.*面积统计.*制图/)
  await button('继续执行').onClick()
  await nextTick()
  assert.deepEqual(posts, [])

  await button('停止任务').onClick()
  await setImmediate()
  await button('确认停止').onClick()
  await setImmediate()
  assert.deepEqual(posts, [['/tasks/34/stop', { expected_attempt_no: 1 }]])
  assert.match(text(), /正在停止/)
  assert.equal(button('移除已停止记录'), undefined)

  task = { ...task, status: 'STOPPED', phase: 'STOPPED', revision: 3, stop_preserves_shared_work: true }
  t.mock.timers.tick(1500)
  await setImmediate()
  assert.match(text(), /已停止.*其他任务仍需要的计算会继续/)
  assert.ok(button('移除已停止记录'))
})

test('确认停止重新读取两期状态，只描述仍受影响的计算和已保存成果', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  const stale = {
    ...row(1, 'ENSURING_AFTER'), can_stop: true, current_attempt_no: 1,
    periods: { before: { status: 'SUCCEEDED' }, after: { status: 'PROCESSING' } },
  }
  let current = {
    ...stale, phase: 'COMPUTING_MATRIX', revision: 2,
    periods: { before: { status: 'SUCCEEDED' }, after: { status: 'SUCCEEDED' } }, attempts: [],
  }
  http.get = async path => path === '/tasks/34' ? current : { items: [stale], total: 1, active_count: 1 }
  http.post = () => assert.fail('只打开确认窗口不能提交停止')
  const { app, button, find, text } = mountTaskView(TaskList, {}, pinia)
  t.after(() => app.unmount())
  await setImmediate()
  await button('停止任务').onClick()
  await setImmediate()

  const textContent = text(find('ElDialog'))
  assert.match(textContent, /停止.*变化面积统计、制图.*保留前期影像和后期影像/)
  assert.doesNotMatch(textContent, /后期影像分类/)
  assert.ok(button('确认停止'))

  await button('继续执行').onClick()
  await nextTick()
  current = { ...current, current_attempt_no: 2, revision: 3 }
  await button('停止任务').onClick()
  await setImmediate()
  assert.match(text(find('ElDialog')), /任务进度已变化/)
  assert.equal(button('确认停止'), undefined)
})

test('已取消消息打开包含已取消尝试的最新详情，只提供查看和移除', async t => {
  const { default: TaskDetail } = await server.ssrLoadModule('/src/components/task/TaskDetailDialog.vue')
  const pinia = createPinia()
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] })
  await router.push('/')
  const item = {
    ...row(2, 'CANCELLED', 'CANCELLED'), kind: 'identification', title: '测试地物识别任务',
    can_cancel: false, current_attempt_no: 1, target: { kind: 'identification', id: 'result-1' },
    attempts: [{ number: 1, status: 'CANCELLED', started_at: row().created_at, finished_at: row().updated_at, failure_reason: null }],
  }
  http.get = async url => {
    assert.equal(url, '/tasks/34')
    return item
  }
  http.post = () => assert.fail('打开消息时不能发起写操作')
  const message = { id: 17, operation_type: 'identification', outcome: 'cancelled', title: '地物识别任务 #34 已取消',
    reason: null, created_at: item.updated_at, read_at: null }
  const { app, button, text } = mountTaskView(TaskDetail, { id: 34, message, allowRemoval: true }, pinia, router)
  t.after(() => app.unmount())
  await setImmediate()
  assert.match(text(), /测试地物识别任务.*已取消排队/)
  assert.ok(button('回到原任务'))
  assert.ok(button('移除已取消记录'))
  assert.equal(button('重试原任务…'), undefined)
})

test('取消尚未返回时切换账号，关闭旧确认并隔离迟到的取消结果', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  const login = (id, username) => users.startSession({ token: `token-${id}`, userInfo: { id, username, is_admin: false } }, users.sessionVersion)
  login(3, '甲')
  const first = { ...row(1, 'QUEUED', 'QUEUED'), title: '甲的排队任务', can_cancel: true, current_attempt_no: 1 }
  const second = { ...first, id: 35, title: '乙的排队任务' }
  let secondReads = 0
  http.get = async () => {
    if (users.userInfo.id === 3) return { items: [first], total: 1, active_count: 1 }
    secondReads++
    return { items: [second], total: 1, active_count: 1 }
  }
  const pending = Promise.withResolvers()
  http.post = async (url, body) => {
    assert.equal(url, '/tasks/34/cancel')
    assert.deepEqual(body, { expected_attempt_no: 1 })
    return pending.promise
  }
  const { app, button, text } = mountTaskView(TaskList, {}, pinia)
  t.after(() => app.unmount())
  await setImmediate()
  await button('取消排队').onClick()
  await nextTick()
  const submission = button('确认取消').onClick()
  login(4, '乙')
  await setImmediate()
  assert.match(text(), /乙的排队任务/)
  assert.doesNotMatch(text(), /甲的排队任务|仅取消本项任务/)
  assert.equal(button('确认取消'), undefined)
  const initialSecondReads = secondReads
  pending.resolve(null)
  await submission
  await setImmediate()
  assert.equal(secondReads, initialSecondReads)
  assert.match(text(), /乙的排队任务.*排队中/)
})

test('从任务列表核对原图和独立成果，确认仅移除选中的失败记录', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  const failed = { ...row(1, 'FAILED', 'FAILED'), title: '旧失败任务' }
  const other = { ...failed, id: 35, title: '同图的新失败任务' }
  const active = { ...row(1, 'QUEUED', 'QUEUED'), id: 36, title: '排队任务' }
  let tasks = [failed, other, active]
  let listQueries = 0
  http.get = async url => {
    assert.equal(url, '/tasks')
    listQueries += 1
    return { items: tasks, total: tasks.length, active_count: 1 }
  }
  const posts = []
  http.post = async (url, body) => {
    posts.push([url, body])
    if (url === '/tasks/34/removal-preview') return {
      confirmation_token: 'test-preview',
      images: [{ id: 6, name: '南通 2023.tif' }],
      retained_results: [{ id: 'existing-result', name: '一期分类成果' }],
    }
    assert.equal(url, '/tasks/34/remove')
    assert.deepEqual(body, { confirmation_token: 'test-preview' })
    tasks = [other, active]
    return null
  }
  const { app, button, text } = mountTaskView(TaskList, {}, pinia)
  t.after(() => app.unmount())
  await setImmediate()
  assert.ok(button('移除失败记录', 1))
  assert.equal(button('移除失败记录', 2), undefined)
  await button('移除失败记录').onClick()
  await setImmediate()
  assert.deepEqual(posts.map(([url]) => url), ['/tasks/34/removal-preview'])
  assert.match(text(), /南通 2023\.tif/)
  assert.match(text(), /一期分类成果/)
  assert.match(text(), /任务编号 34.*地物分类对比/)
  assert.match(text(), /不会删除原图/)
  assert.match(text(), /无法重试/)
  await button('确认移除').onClick()
  await setImmediate()
  assert.doesNotMatch(text(), /旧失败任务/)
  assert.match(text(), /同图的新失败任务.*排队任务/)
  assert.ok(listQueries > 1)
})

test('缺原版本的旧失败详情可以预览，取消后仍可查看该失败记录', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskDetail } = await server.ssrLoadModule('/src/components/task/TaskDetailDialog.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: { render: () => null } }] })
  await router.push('/')
  http.get = async () => ({
    ...row(1, 'FAILED', 'FAILED'), attempts: [], legacy_unverified: true,
    retry_unavailable_reason: '原模型版本不可用，无法重试。',
  })
  const posts = []
  http.post = async url => {
    posts.push(url)
    return { confirmation_token: 'legacy-preview', images: [], retained_results: [] }
  }
  const { app, button, text } = mountTaskView(TaskDetail, { id: 34, message: null, allowRemoval: true }, pinia, router)
  t.after(() => app.unmount())
  await setImmediate()
  assert.match(text(), /原模型版本不可用/)
  await button('移除失败记录').onClick()
  await setImmediate()
  assert.doesNotMatch(text(), /成果将保留/)
  assert.match(text(), /没有需要解除的原图引用/)
  await button('取消').onClick()
  await nextTick()
  assert.deepEqual(posts, ['/tasks/34/removal-preview'])
  assert.match(text(), /原模型版本不可用/)
  assert.ok(button('移除失败记录'))
  assert.equal(button('确认移除'), undefined)
})

test('确认收到预览失效反馈后，需要重新预览和确认', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  let tasks = [{ ...row(1, 'FAILED', 'FAILED'), title: '待移除的失败任务' }]
  http.get = async () => ({ items: tasks, total: tasks.length, active_count: 0 })
  let previews = 0
  const confirmed = []
  http.post = async (url, body) => {
    if (url === '/tasks/34/removal-preview') return {
      confirmation_token: `preview-${++previews}`,
      images: [{ id: previews, name: `原图 ${previews}` }],
      retained_results: [],
    }
    assert.equal(url, '/tasks/34/remove')
    confirmed.push(body.confirmation_token)
    if (body.confirmation_token === 'preview-1') throw new AxiosError('conflict', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 409,
      data: { code: 409, message: '任务移除预览已失效，请重新预览', data: { error_code: 'TASK_REMOVAL_PREVIEW_EXPIRED' } },
    })
    tasks = []
    return null
  }
  const { app, button, text } = mountTaskView(TaskList, {}, pinia)
  t.after(() => app.unmount())
  await setImmediate()
  await button('移除失败记录').onClick()
  await setImmediate()
  assert.match(text(), /原图 1/)
  await button('确认移除').onClick()
  await nextTick()
  assert.match(text(), /预览已失效，请重新预览后再确认/)
  assert.equal(button('确认移除'), undefined)
  assert.ok(button('移除失败记录'))
  await button('重新预览').onClick()
  await nextTick()
  assert.match(text(), /原图 2/)
  assert.deepEqual(confirmed, ['preview-1'])
  await button('确认移除').onClick()
  await setImmediate()
  assert.deepEqual(confirmed, ['preview-1', 'preview-2'])
  assert.doesNotMatch(text(), /待移除的失败任务/)
})

test('代理返回 404 时可以重新预览，业务确认任务不可见后才将其移出列表', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  let tasks = [row(1, 'FAILED', 'FAILED')]
  http.get = async () => ({ items: tasks, total: tasks.length, active_count: 0 })
  let previews = 0
  http.post = async url => {
    assert.equal(url, '/tasks/34/removal-preview')
    if (++previews === 1) throw new AxiosError('not found', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 404, data: '<html>Not Found</html>',
    })
    tasks = []
    throw new AxiosError('not found', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 404,
      data: { code: 404, message: '找不到这条任务，请返回个人任务页核对', data: { error_code: 'TASK_NOT_FOUND' } },
    })
  }
  const { app, button, text } = mountTaskView(TaskList, {}, pinia)
  t.after(() => app.unmount())
  await setImmediate()
  await button('移除失败记录').onClick()
  await setImmediate()
  assert.match(text(), /暂时查不到结果/)
  assert.ok(button('移除失败记录'))
  assert.equal(button('确认移除'), undefined)
  await button('重新预览').onClick()
  await setImmediate()
  assert.match(text(), /这条任务已不可查看/)
  assert.equal(button('重新预览'), undefined)
  assert.equal(button('移除失败记录'), undefined)
})

test('单期识别仍在处理时显示等待提示，稍后重新预览才能确认移除', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  let tasks = [{ ...row(1, 'FAILED', 'FAILED'), title: '仍有关联识别的失败对比' }]
  http.get = async () => ({ items: tasks, total: tasks.length, active_count: 0 })
  const waiting = '这条任务的单期识别仍在处理，请稍后重新预览。'
  const pending = new AxiosError('conflict', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: 409, data: { code: 409, message: waiting, data: { error_code: 'TASK_REMOVAL_PENDING' } },
  })
  let previews = 0
  const confirmations = []
  http.post = async (url, body) => {
    if (url === '/tasks/34/removal-preview') {
      if (++previews === 1) throw pending
      return { confirmation_token: `preview-${previews}`, images: [], retained_results: [] }
    }
    assert.equal(url, '/tasks/34/remove')
    confirmations.push(body.confirmation_token)
    if (body.confirmation_token === 'preview-2') throw pending
    tasks = []
    return null
  }
  const { app, button, text } = mountTaskView(TaskList, {}, pinia)
  t.after(() => app.unmount())
  await setImmediate()
  await button('移除失败记录').onClick()
  await setImmediate()
  assert.ok(text().includes(waiting))
  assert.equal(button('确认移除'), undefined)
  assert.deepEqual(confirmations, [])
  await button('重新预览').onClick()
  await button('确认移除').onClick()
  await nextTick()
  assert.ok(text().includes(waiting))
  assert.ok(button('移除失败记录'))
  assert.equal(button('确认移除'), undefined)
  await button('重新预览').onClick()
  assert.deepEqual(confirmations, ['preview-2'])
  await button('确认移除').onClick()
  await setImmediate()
  assert.deepEqual(confirmations, ['preview-2', 'preview-3'])
  assert.doesNotMatch(text(), /仍有关联识别的失败对比/)
})

test('移除最后一页的唯一任务后回到前一页，迟到的轮询结果不会恢复已移除记录', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  const firstPage = Array.from({ length: 20 }, (_, index) => ({
    ...row(1, 'SUCCEEDED', 'SUCCEEDED'), id: index + 1, title: `已完成任务 ${index + 1}`,
  }))
  const lastPage = { ...row(1, 'FAILED', 'FAILED'), title: '最后一页的失败任务' }
  const pageQueries = []
  let removed = false
  let respondToOldPoll
  http.get = async (url, { params }) => {
    assert.equal(url, '/tasks')
    pageQueries.push(params.page)
    const previousLastPage = { items: [lastPage], total: 21, active_count: 0 }
    if (params.page === 1) return { items: firstPage, total: removed ? 20 : 21, active_count: 0 }
    if (removed) return { items: [], total: 20, active_count: 0 }
    if (pageQueries.length === 2) return previousLastPage
    return new Promise(resolve => { respondToOldPoll = () => resolve(previousLastPage) })
  }
  http.post = async url => {
    if (url === '/tasks/34/removal-preview') return {
      confirmation_token: 'last-page', images: [], retained_results: [],
    }
    assert.equal(url, '/tasks/34/remove')
    removed = true
    return null
  }
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] })
  const { app, button, text, find } = mountTaskView(TaskList, {}, pinia)
  t.after(() => { app.unmount(); t.mock.timers.reset() })
  await setImmediate()
  find('ElPagination')['onUpdate:currentPage'](2)
  await setImmediate()
  assert.match(text(), /最后一页的失败任务/)
  t.mock.timers.tick(7500)
  await setImmediate()
  assert.equal(typeof respondToOldPoll, 'function')
  await button('移除失败记录').onClick()
  await setImmediate()
  await button('确认移除').onClick()
  await setImmediate()
  assert.match(text(), /已完成任务 1/)
  assert.doesNotMatch(text(), /最后一页的失败任务/)
  respondToOldPoll()
  await setImmediate()
  assert.doesNotMatch(text(), /最后一页的失败任务/)
  assert.equal(pageQueries.at(-1), 1)
})

test('切换账号隔离迟到的移除预览', async t => {
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const { default: TaskList } = await server.ssrLoadModule('/src/components/task/PersonalTaskList.vue')
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  users.startSession({ token: 'one', userInfo: { id: 3, username: '甲', is_admin: false } }, users.sessionVersion)
  http.get = async () => ({
    items: [{ ...row(1, 'FAILED', 'FAILED'), id: users.token === 'one' ? 34 : 35 }], total: 1, active_count: 0,
  })
  let respondToPreviousAccount
  http.post = async url => {
    if (url === '/tasks/34/removal-preview') return new Promise(resolve => {
      respondToPreviousAccount = () => resolve({
        confirmation_token: 'old', images: [{ id: 6, name: '前一账号原图' }], retained_results: [],
      })
    })
    assert.equal(url, '/tasks/35/removal-preview')
    return { confirmation_token: 'current', images: [{ id: 7, name: '当前账号原图' }], retained_results: [] }
  }
  const { app, button, text } = mountTaskView(TaskList, {}, pinia)
  t.after(() => app.unmount())
  await setImmediate()
  await button('移除失败记录').onClick()
  await setImmediate()
  assert.match(text(), /正在核对.*原图/)
  users.startSession({ token: 'two', userInfo: { id: 4, username: '乙', is_admin: false } }, users.sessionVersion)
  await setImmediate()
  assert.doesNotMatch(text(), /正在核对.*原图/)
  await button('移除失败记录').onClick()
  await setImmediate()
  respondToPreviousAccount()
  await nextTick()
  assert.match(text(), /当前账号原图/)
  assert.doesNotMatch(text(), /前一账号原图/)
  assert.ok(button('确认移除'))
})
