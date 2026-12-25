/* eslint vue/one-component-per-file: "off" -- Element Plus adapters for the in-memory renderer. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { cloneVNode, defineComponent, h, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'

const http = { get: null, post: null, delete: null }
globalThis.__notificationHttp = http
const server = await createTestServer({
  plugins: [{
    name: 'notification-http-test',
    enforce: 'pre',
    resolveId(id) {
      if (id === 'element-plus') return '\0notification-element-plus'
    },
    load(id) {
      if (id === '\0notification-element-plus') return 'export const ElMessage = { success() {}, error() {}, warning() {} }'
      if (id.endsWith('/utils/http/request.ts')) return 'export default globalThis.__notificationHttp'
      if (id.endsWith('.vue')) return compileTestComponent(id, 'notification-test')
    },
  }],
})
test.after(async () => {
  await server.close()
  delete globalThis.__notificationHttp
})

const item = (id, outcome = 'success') => ({
  id, operation_type: 'model_validation', outcome, title: `模型验证 ${id}`, reason: null,
  created_at: '2026-12-25T00:00:00Z', read_at: null,
})
const counts = { success: 0, failed: 0, partial: 0, cancelled: 0, stopped: 0 }

async function start() {
  const { useNotificationStore } = await server.ssrLoadModule('/src/stores/notification.ts')
  const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
  const pinia = createPinia()
  setActivePinia(pinia)
  const users = useUsersStore()
  users.startSession({ token: 'first', userInfo: { id: 11, username: '甲', is_admin: true } }, users.sessionVersion)
  return { users, notifications: useNotificationStore(), pinia }
}

function nodes(node) { return [node, ...(node.children || []).flatMap(nodes)] }
function textOf(node) { return (node.text || '') + (node.children || []).map(textOf).join('') }
async function flush() { await setImmediate(); await nextTick() }

async function mountCenter(pinia) {
  const { default: Center } = await server.ssrLoadModule('/src/views/notification/NotificationCenter.vue')
  const placeholder = defineComponent({ setup: () => () => h('div') })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/', component: placeholder }] })
  await router.push('/')
  const app = renderer.createApp(Center).use(pinia).use(router)
  app.component('ElPopover', defineComponent({
    props: { visible: Boolean },
    emits: ['update:visible'],
    setup(props, { slots, emit }) {
      return () => h('section', [
        cloneVNode(slots.reference()[0], { onClick: () => emit('update:visible', !props.visible) }),
        props.visible ? slots.default() : null,
      ])
    },
  }))
  app.component('ElDialog', defineComponent({
    props: { modelValue: Boolean, title: { type: String, required: true } },
    setup(props, { slots }) {
      return () => props.modelValue ? h('section', { title: props.title }, [slots.default(), slots.footer?.()]) : null
    },
  }))
  app.component('ElButton', defineComponent({
    setup(_, { attrs, slots }) {
      return () => h('button', attrs, slots.default())
    },
  }))
  app.component('ElIcon', defineComponent({
    setup(_, { slots }) {
      return () => h('i', slots.default())
    },
  }))
  const root = { children: [] }
  app.mount(root)
  await flush()
  return { app, root }
}

test('离线消息只显示五类汇总，在线消息按到达顺序领取，关闭一条不改变未读且下一轮不重弹', async () => {
  const { notifications } = await start()
  const claims = []
  let latestId = 16
  http.get = async url => {
    assert.equal(url, '/notifications/unread')
    return { unread_count: latestId, latest_id: latestId }
  }
  http.post = async (url, { mode }) => {
    assert.equal(url, '/notifications/reminders')
    claims.push(mode)
    if (mode === 'offline') {
      return { cursor: 16, has_more: false, items: [], counts: { success: 10, failed: 2, partial: 1, cancelled: 2, stopped: 1 } }
    }
    return { cursor: 18, has_more: false, items: [item(17), item(18, 'failed')], counts }
  }
  await notifications.refresh()
  assert.deepEqual(notifications.offlineSummaries, [{ id: 16, counts: { success: 10, failed: 2, partial: 1, cancelled: 2, stopped: 1 } }])
  assert.deepEqual(notifications.reminders, [])
  notifications.dismissSummary(16)

  latestId = 18
  await notifications.refresh()
  assert.deepEqual(notifications.reminders.map(message => message.id), [17, 18])
  notifications.dismiss(17)
  await notifications.refresh()
  assert.deepEqual(notifications.reminders.map(message => message.id), [18])
  assert.equal(notifications.unreadCount, 18)
  assert.deepEqual(claims, ['offline', 'online'])
})

test('再次断网回来仅汇总新增消息，未关闭的上一批汇总仍可查看', async () => {
  const { notifications } = await start()
  let latest = 3
  http.get = async () => ({ unread_count: latest, latest_id: latest })
  http.post = async () => ({
    cursor: latest, items: [], counts: latest === 3 ? { ...counts, success: 3 } : { ...counts, failed: 1 }, has_more: false,
  })
  await notifications.refresh()
  latest = 4
  await notifications.refresh(true)
  assert.deepEqual(notifications.offlineSummaries.map(summary => summary.counts), [
    { ...counts, success: 3 },
    { ...counts, failed: 1 },
  ])
  notifications.dismissSummary(3)
  assert.deepEqual(notifications.offlineSummaries.map(summary => summary.id), [4])
})

test('恢复连接时已有未读查询在途，仍把新增离线结果汇总一次', async () => {
  const { notifications } = await start()
  const modes = []
  let reply
  http.get = async () => ({ unread_count: 0, latest_id: 5 })
  http.post = async (url, { mode }) => {
    modes.push(mode)
    return modes.length === 1
      ? { cursor: 5, items: [], counts, has_more: false }
      : {
        cursor: 6, items: mode === 'online' ? [item(6)] : [],
        counts: mode === 'online' ? counts : { ...counts, success: 1 },
        has_more: false,
      }
  }
  await notifications.refresh()
  http.get = () => new Promise(resolve => { reply = resolve })
  const usual = notifications.refresh()
  const reconnect = notifications.refresh(true)
  http.get = async () => ({ unread_count: 1, latest_id: 6 })
  reply({ unread_count: 1, latest_id: 6 })
  await Promise.all([usual, reconnect])
  assert.deepEqual(modes, ['offline', 'offline'])
  assert.equal(notifications.offlineSummaries[0].counts.success, 1)
  assert.deepEqual(notifications.reminders, [])
})

test('倒序列表继续查询旧消息，点击时读取权限及历史内容，显式已读更新未读数', async () => {
  const { notifications } = await start()
  const calls = []
  http.get = async (url, options) => {
    if (url === '/notifications/unread') return { unread_count: 2, latest_id: 8 }
    assert.equal(url, '/notifications')
    calls.push(options.params)
    return options.params.before_id === 5
      ? { items: [item(4)], next_before_id: null }
      : { items: [item(8, 'failed'), item(5)], next_before_id: 5 }
  }
  http.post = async url => {
    calls.push(url)
    if (url === '/notifications/8/open') {
      return { item: { ...item(8, 'failed'), reason: '验证超时', read_at: '2026-12-25T00:00:00Z' },
        unread_count: 2,
        target: { status: 'deleted', model_id: null, version_id: null } }
    }
    return { unread_count: url === '/notifications/read-all' ? 0 : 1 }
  }

  await notifications.loadList()
  await notifications.loadList(true)
  assert.deepEqual(notifications.items.map(message => message.id), [8, 5, 4])
  assert.ok(notifications.items.every(message => message.read_at === null))
  const opened = await notifications.open(8)
  assert.equal(opened.target.status, 'deleted')
  assert.equal(opened.item.reason, '验证超时')
  assert.deepEqual(notifications.items.map(message => Boolean(message.read_at)), [true, false, false])
  await notifications.markRead(5)
  assert.equal(notifications.unreadCount, 1)
  await notifications.markRead(null)
  assert.equal(notifications.unreadCount, 0)
  assert.ok(notifications.items.every(message => message.read_at !== null))
  assert.deepEqual(calls, [{ limit: 20 }, { limit: 20, before_id: 5 }, '/notifications/8/open', '/notifications/5/read', '/notifications/read-all'])
})

test('拒绝包含无效消息时间的列表，让当前页面可以重试读取', async () => {
  const { notifications } = await start()
  http.get = async () => ({ items: [{ ...item(3), created_at: 'invalid' }], next_before_id: null })
  await assert.rejects(notifications.loadList(), { code: 'ERR_BAD_RESPONSE' })
  assert.deepEqual(notifications.items, [])
  assert.equal(notifications.loading, false)
  http.get = async () => ({ items: [item(3)], next_before_id: null })
  await notifications.loadList()
  assert.deepEqual(notifications.items.map(message => message.id), [3])
})

test('切换账号立即清除已显示的消息，忽略上一个账号迟到的详情', async () => {
  const { users, notifications } = await start()
  http.get = async () => ({ items: [item(23)], next_before_id: null })
  let reply
  http.post = () => new Promise(resolve => { reply = resolve })

  await notifications.loadList()
  const pending = notifications.open(23)
  users.startSession({ token: 'second', userInfo: { id: 12, username: '乙', is_admin: true } }, users.sessionVersion)
  assert.deepEqual(notifications.items, [])
  reply({
    item: { ...item(23), read_at: '2026-12-25T00:00:00Z' }, unread_count: 2,
    target: { status: 'available', model_id: 10, version_id: 20 },
  })
  assert.equal(await pending, null)
  assert.equal(notifications.unreadCount, 0)
})

test('列表刷新期间收到新消息，稍晚回来的列表仍保留该条并按时间倒序', async () => {
  const { notifications } = await start()
  let reply
  let latest = 5
  http.get = async url => url === '/notifications/unread'
    ? { unread_count: latest, latest_id: latest }
    : new Promise(resolve => { reply = resolve })
  http.post = async (url, { mode }) => mode === 'offline'
    ? { cursor: 5, items: [], counts, has_more: false }
    : { cursor: 6, items: [item(6)], counts, has_more: false }
  await notifications.refresh()

  const request = notifications.loadList()
  latest = 6
  await notifications.refresh()
  reply({ items: [item(5)], next_before_id: null })
  await request
  assert.deepEqual(notifications.items.map(message => message.id), [6, 5])
})

test('已读请求先于在途提醒返回时，旧提醒不恢复未读状态或再次弹出', async () => {
  const { notifications } = await start()
  let reply
  let latestId = 1
  http.get = async url => url === '/notifications/unread'
    ? { unread_count: 1, latest_id: latestId }
    : { items: [item(2)], next_before_id: null }
  http.post = async (url, body) => {
    if (url === '/notifications/2/read') return { unread_count: 0 }
    if (body.mode === 'offline') return { cursor: 1, items: [], counts, has_more: false }
    return new Promise(resolve => { reply = resolve })
  }
  await notifications.refresh()
  latestId = 2
  await notifications.loadList()
  const polling = notifications.refresh()
  await flush()
  await notifications.markRead(2)
  reply({ cursor: 2, items: [item(2)], counts, has_more: false })
  await polling
  assert.equal(notifications.unreadCount, 0)
  assert.ok(notifications.items[0].read_at)
  assert.deepEqual(notifications.reminders, [])
})

test('从铃铛查看和关闭提醒不改变未读，清空已读显示数量且取消不提交', async t => {
  const { notifications, pinia } = await start()
  const time = '2026-12-25T00:00:00Z'
  const requests = []
  const newest = { ...item(6, 'failed'), title: '模型乙验证失败', reason: '验证超时' }
  let list = [{ ...item(5), title: '模型甲验证通过', read_at: time }]
  http.get = async url => {
    requests.push(url)
    if (url.endsWith('/unread')) return { unread_count: list[0].read_at === null ? 1 : 0, latest_id: list[0].id }
    if (url.endsWith('/read')) return { count: 1, before: time }
    return { items: list, next_before_id: null }
  }
  http.post = async (url, body) => {
    requests.push(url)
    assert.equal(url, '/notifications/reminders')
    if (body.mode === 'offline') return { cursor: 5, items: [], counts, has_more: false }
    return { cursor: 6, items: [newest], counts, has_more: false }
  }
  http.delete = async (url, { params }) => {
    requests.push(url)
    assert.deepEqual(params, { before: time })
    list = list.filter(message => message.read_at === null)
    return { deleted_count: 1 }
  }
  await notifications.refresh()
  list = [newest, ...list]
  await notifications.refresh()

  globalThis.document = Object.assign(new EventTarget(), { hidden: true })
  globalThis.window = new EventTarget()
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  t.after(() => {
    delete globalThis.document
    delete globalThis.window
    delete globalThis.ResizeObserver
  })
  const { app, root } = await mountCenter(pinia)
  const button = label => nodes(root).find(node => node.tag === 'button' && textOf(node).trim() === label)
  const bell = () => nodes(root).find(node => node.tag === 'button' && node['aria-label'] === '个人消息，1 条未读')
  try {
    assert.match(textOf(root), /模型乙验证失败.*验证超时.*查看原因/)
    const dismiss = nodes(root).find(node => node['aria-label'] === '稍后再看')
    dismiss.onClick({ stopPropagation() {}, preventDefault() {} })
    await flush()
    assert.doesNotMatch(textOf(root), /验证超时/)
    bell().onClick()
    await flush()
    assert.match(textOf(root), /最近消息.*模型乙验证失败.*模型甲验证通过/)
    button('查看全部消息').onClick()
    await flush()
    button('清空已读').onClick()
    await flush()
    assert.match(textOf(root), /将清除 1 条已读消息/)
    button('取消').onClick()
    await flush()
    assert.doesNotMatch(textOf(root), /将清除 1 条已读消息/)
    assert.equal(requests.filter(url => url === '/notifications/read').length, 1)

    button('清空已读').onClick()
    await flush()
    button('确认清空').onClick()
    await flush()
    assert.equal(requests.filter(url => url === '/notifications/read').length, 3)
    assert.doesNotMatch(textOf(root), /模型甲验证通过/)
    assert.match(textOf(root), /模型乙验证失败/)
    assert.ok(bell())
  } finally {
    app.unmount()
  }
})
