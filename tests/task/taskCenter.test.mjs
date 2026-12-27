/* eslint vue/one-component-per-file: "off" -- Element Plus adapters for the in-memory renderer. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { createPinia, setActivePinia } from 'pinia'
import { h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { setImmediate, setTimeout as delay } from 'node:timers/promises'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'

const http = { get: null }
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
