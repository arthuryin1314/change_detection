/* eslint vue/one-component-per-file: "off" -- Element Plus adapters for the in-memory renderer. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import { setImmediate } from 'node:timers/promises'
import { defineComponent, h, nextTick } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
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
const unread = (unread_count, latest_id, allowed_types = ['model_validation']) => ({ unread_count, latest_id, allowed_types })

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

test('地图发布消息按点击时核实的影像版本跳转，已删除时只显示历史消息', async () => {
  const { notifications } = await start()
  const { notificationTarget } = await server.ssrLoadModule('/src/utils/notification/display.ts')
  const message = { ...item(19, 'failed'), operation_type: 'image_map_publication', title: '原图已保存，地图预览失败' }
  let target = { status: 'available', image_id: 7, content_version: 'current-version' }
  http.post = async url => {
    assert.equal(url, '/notifications/19/open')
    return { item: message, unread_count: 0, target }
  }
  const opened = await notifications.open(19)
  assert.equal(opened.item.title, message.title)
  assert.deepEqual(notificationTarget(opened), {
    label: '查看影像预览', location: { name: 'Database', query: { imageId: 7, imageVersion: 'current-version' } },
  })
  target = { status: 'deleted', image_id: null, content_version: null }
  const deleted = await notifications.open(19)
  assert.equal(deleted.target.status, 'deleted')
  assert.equal(notificationTarget(deleted), null)
})

test('补图消息按点击时的权限打开原变化历史，已删除和失权时没有结果入口', async () => {
  const { notifications } = await start()
  const { notificationTarget } = await server.ssrLoadModule('/src/utils/notification/display.ts')
  const message = { ...item(23), operation_type: 'change_mapping', title: '转移图已生成' }
  let target = { status: 'available', change_result_id: 178 }
  http.post = async url => {
    assert.equal(url, '/notifications/23/open')
    return { item: message, unread_count: 0, target }
  }
  const open = await notifications.open(23)
  assert.deepEqual(notificationTarget(open), {
    label: '查看变化记录',
    location: { name: 'ChangeHistory', query: { mode: 'classification', resultId: 178 } },
  })
  for (const status of ['deleted', 'forbidden', 'expired']) {
    target = { status }
    const unavailable = await notifications.open(23)
    assert.equal(unavailable.target.status, status)
    assert.equal(notificationTarget(unavailable), null)
  }
})

test('地图成功仅入消息列表，失败仍在线提醒，两条都保留为未读', async () => {
  const { notifications } = await start()
  const success = { ...item(1), operation_type: 'image_map_publication', title: '地图预览已就绪' }
  const failure = { ...item(2, 'failed'), operation_type: 'image_map_publication', title: '原图已保存，地图预览失败' }
  let delivered = false
  http.get = async url => url === '/notifications/unread'
    ? unread(delivered ? 2 : 0, delivered ? 2 : 0, ['image_map_publication'])
    : { items: [], next_before_id: null }
  http.post = async (_, { mode }) => mode === 'offline'
    ? { cursor: 0, has_more: false, items: [], counts }
    : { cursor: 2, has_more: false, items: [success, failure], counts }
  await notifications.refresh()
  await notifications.loadList()
  delivered = true
  await notifications.refresh()

  assert.deepEqual(notifications.reminders, [failure])
  assert.deepEqual(notifications.items, [failure, success])
  assert.equal(notifications.unreadCount, 2)
})

async function mountCenter(pinia) {
  const { default: Center } = await server.ssrLoadModule('/src/views/notification/NotificationCenter.vue')
  const { default: TaskPage } = await server.ssrLoadModule('/src/views/task/index.vue')
  const placeholder = defineComponent({ setup: () => () => h('div') })
  const router = createRouter({ history: createMemoryHistory(), routes: [
    { path: '/', component: placeholder }, { path: '/tasks', name: 'TaskCenter', component: TaskPage },
    { path: '/binary-change', name: 'BinaryChange', component: placeholder },
  ] })
  await router.push('/')
  const app = renderer.createApp({ render: () => h('div', [h(Center), h(RouterView)]) }).use(pinia).use(router)
  app.component('ElDrawer', defineComponent({
    props: { modelValue: Boolean },
    setup(props, { slots }) {
      return () => props.modelValue ? h('section', slots.default()) : null
    },
  }))
  app.component('ElPagination', defineComponent({ render: () => null }))
  app.component('ElSteps', defineComponent({ render: () => null }))
  app.component('ElStep', defineComponent({ render: () => null }))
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
  return { app, root, router }
}

for (const [scenario, label] of [
  ['ready', '直接发起浏览器下载'],
  ['expired', '过期后查看最新状态'],
  ['removed', '消息已清除时关闭提醒并刷新列表'],
  ['deleted', '来源历史已删除时仅显示消息快照及删除提示'],
  ['deleted-during-open', '来源在打开消息后删除时停止下载并显示删除提示'],
]) {
  test(`ZIP 完成弹窗${label}`, async t => {
    const expired = scenario === 'expired'
    const { notifications, pinia } = await start()
    const title = '地物分类对比 · ZIP 打包完成'
    const message = { ...item(18), title, operation_type: 'change_zip' }
    const original = { id: 53, result_id: '178', status: expired ? 'expired' : 'ready', progress: 100,
      expires_at: new Date(Date.now() + (expired ? -10000 : 3600000)).toISOString(), size_bytes: 512, reason: null }
    const task = {
      id: 35, kind: 'change_zip', title, status: 'SUCCEEDED', phase: 'READY', revision: 1,
      created_at: message.created_at, updated_at: message.created_at, periods: null,
      queue_position: null, wait_reason: null, target: { kind: 'change_zip', id: '53', result_id: '178' },
      failure_reason: null, retry_unavailable_reason: null, legacy_unverified: false, zip_item: original, attempts: [],
    }
    const downloadUrl = '/api/exports/change-zip/53/download/file/grant'
    let received = false
    let listReads = 0
    const written = []
    http.get = async url => {
      if (url === '/notifications/unread') return unread(received ? 1 : 0, received ? 18 : 0, ['change_zip'])
      if (url === '/notifications') {
        listReads++
        return { items: [], next_before_id: null }
      }
      assert.notEqual(scenario, 'deleted', '已删除消息不得请求任务详情或 ZIP')
      if (url === '/tasks/35') return task
      assert.equal(url, '/exports/change-zip')
      return original
    }
    http.post = async (url, body) => {
      if (url === '/notifications/reminders') return body.mode === 'online'
        ? { cursor: 18, items: [message], has_more: false, counts }
        : { cursor: 0, items: [], has_more: false, counts }
      written.push(url)
      if (url === '/notifications/18/open' && scenario === 'removed') {
        throw new AxiosError('Not found', 'ERR_BAD_REQUEST', undefined, undefined, { status: 404 })
      }
      if (url === '/notifications/18/open') return {
        item: { ...message, read_at: message.created_at }, unread_count: 0,
        target: scenario === 'deleted' ? { status: 'deleted' } : { status: 'available', task_id: 35 },
      }
      assert.equal(url, '/exports/change-zip/53/download')
      if (scenario === 'deleted-during-open') {
        throw new AxiosError('Not found', 'ERR_BAD_REQUEST', undefined, undefined, {
          status: 404,
          data: { code: 404, message: '来源历史已删除。', data: { error_code: 'EXPORT_SOURCE_DELETED' } },
        })
      }
      return { url: downloadUrl }
    }
    const downloads = []
    globalThis.document = Object.assign(new EventTarget(), { hidden: true,
      createElement: () => ({ click() { downloads.push(this.href) } }),
    })
    globalThis.window = new EventTarget()
    globalThis.ResizeObserver = class { observe() {} disconnect() {} }
    let app
    t.after(() => {
      app?.unmount()
      delete globalThis.document
      delete globalThis.window
      delete globalThis.ResizeObserver
    })
    await notifications.refresh()
    received = true
    await notifications.refresh()
    const mounted = await mountCenter(pinia)
    app = mounted.app
    const { root } = mounted
    const button = label => nodes(root).find(node => node.tag === 'button' && textOf(node).trim() === label)

    assert.ok(button('下载 ZIP'))
    button('下载 ZIP').onClick()
    await flush()
    if (scenario === 'removed') {
      assert.deepEqual(written, ['/notifications/18/open'])
      assert.deepEqual(downloads, [])
      assert.deepEqual(notifications.reminders, [])
      assert.equal(listReads, 1)
    } else if (scenario === 'deleted' || scenario === 'deleted-during-open') {
      assert.deepEqual(written, scenario === 'deleted' ? ['/notifications/18/open']
        : ['/notifications/18/open', '/exports/change-zip/53/download'])
      assert.deepEqual(downloads, [])
      assert.match(textOf(root), /地物分类对比 · ZIP 打包完成/)
      assert.match(textOf(root), /对应记录已删除，无法继续查看/)
      assert.ok(!button('下载 ZIP'))
      assert.ok(!button('重新打包'))
    } else if (expired) {
      assert.deepEqual(written, ['/notifications/18/open'])
      assert.deepEqual(downloads, [])
      assert.ok(button('重新打包'))
      assert.match(textOf(root), /ZIP 已到期/)
      assert.ok(!button('立即查询'))
    } else {
      assert.deepEqual(written, ['/notifications/18/open', '/exports/change-zip/53/download'])
      assert.deepEqual(downloads, [downloadUrl])
    }
  })
}

test('离线消息只显示五类汇总，在线消息按到达顺序领取，关闭一条不改变未读且下一轮不重弹', async () => {
  const { notifications } = await start()
  const claims = []
  let latestId = 16
  http.get = async url => {
    assert.equal(url, '/notifications/unread')
    return unread(latestId, latestId)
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
  http.get = async () => unread(latest, latest)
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
  http.get = async () => unread(0, 5)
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
  http.get = async () => unread(1, 6)
  reply(unread(1, 6))
  await Promise.all([usual, reconnect])
  assert.deepEqual(modes, ['offline', 'offline'])
  assert.equal(notifications.offlineSummaries[0].counts.success, 1)
  assert.deepEqual(notifications.reminders, [])
})

test('倒序列表继续查询旧消息，点击时读取权限及历史内容，显式已读更新未读数', async () => {
  const { notifications } = await start()
  const calls = []
  http.get = async (url, options) => {
    if (url === '/notifications/unread') return unread(2, 8)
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
    return url === '/notifications/read-all' ? { unread_count: 0, read_through_id: 8 } : { unread_count: 1 }
  }

  await notifications.loadList()
  await notifications.loadList('older')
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

test('终态任务消息只返回任务编号，打开后同步详情目标与已读状态', async () => {
  const { notifications } = await start()
  const message = { ...item(17), operation_type: 'binary_change', title: '二值检测已完成' }
  const target = { status: 'available', task_id: 41 }
  http.get = async url => {
    assert.equal(url, '/notifications')
    return { items: [message], next_before_id: null }
  }
  http.post = async url => {
    assert.equal(url, '/notifications/17/open')
    return { item: { ...message, read_at: message.created_at }, unread_count: 0, target }
  }
  await notifications.loadList()
  const opened = await notifications.open(17)
  assert.deepEqual(opened.target, target)
  assert.deepEqual(notifications.opened.target, target)
  assert.equal(notifications.items[0].read_at, message.created_at)
  assert.equal(notifications.unreadCount, 0)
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
    ? unread(latest, latest)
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
    ? unread(1, latestId)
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

test('全部已读只同步本批截止消息，回执前领取的更新消息仍未读', async () => {
  const { notifications } = await start()
  let newest = 1
  let reply
  http.get = async url => url === '/notifications/unread'
    ? unread(newest === 3 ? 1 : 0, newest)
    : { items: [item(1)], next_before_id: null }
  http.post = async (url, body) => {
    if (url === '/notifications/read-all') return new Promise(resolve => { reply = resolve })
    return body.mode === 'offline'
      ? { cursor: 1, items: [], counts, has_more: false }
      : { cursor: 3, items: [item(2), item(3)], counts, has_more: false }
  }
  await notifications.refresh()
  await notifications.loadList()
  const reading = notifications.markRead(null)
  await flush()
  newest = 3
  await notifications.refresh()
  reply({ unread_count: 0, read_through_id: 2 })
  await reading
  assert.deepEqual(notifications.items.map(message => [message.id, message.read_at !== null]), [[3, false], [2, true], [1, true]])
  assert.deepEqual(notifications.reminders.map(message => message.id), [3])
  assert.equal(notifications.unreadCount, 1)
})

test('全部已读回执先返回，迟来的同批提醒保持已读且不会再弹', async () => {
  const { notifications } = await start()
  let latestId = 1
  let reply
  http.get = async url => url === '/notifications/unread'
    ? unread(latestId === 1 ? 0 : 1, latestId)
    : { items: [], next_before_id: null }
  http.post = async (url, body) => {
    if (url === '/notifications/read-all') return { unread_count: 0, read_through_id: 2 }
    if (body.mode === 'offline') return { cursor: 1, items: [], counts, has_more: false }
    return new Promise(resolve => { reply = resolve })
  }
  await notifications.refresh()
  await notifications.loadList()
  latestId = 2
  const polling = notifications.refresh()
  await flush()
  await notifications.markRead(null)
  reply({ cursor: 2, items: [item(2)], counts, has_more: false })
  await polling
  assert.equal(notifications.unreadCount, 0)
  assert.ok(notifications.items[0].read_at)
  assert.deepEqual(notifications.reminders, [])
})

test('点开一条被撤销权限的消息时同步隐藏同类旧消息，迟到的提醒也没有受限内容', async () => {
  const { notifications } = await start()
  let latest = 0
  let reply
  const original = id => ({ ...item(id, 'failed'), title: `内部模型 ${id}`, reason: '验证超时' })
  const redacted = { ...item(1), outcome: null, title: '消息内容无权查看', read_at: '2026-12-25T00:00:00Z' }
  http.get = async url => url === '/notifications/unread'
    ? unread(latest, latest)
    : { items: [original(2), original(1)], next_before_id: null }
  http.post = async (url, body) => {
    if (url === '/notifications/1/open') return {
      item: redacted, target: { status: 'forbidden', model_id: null, version_id: null }, unread_count: 2,
    }
    if (body.mode === 'offline') return { cursor: 0, items: [], counts, has_more: false }
    if (latest === 2) return { cursor: 2, items: [original(1), original(2)], counts, has_more: false }
    return new Promise(resolve => { reply = resolve })
  }
  await notifications.refresh()
  latest = 2
  await notifications.refresh()
  await notifications.loadList()
  assert.equal(notifications.reminders.length, 2)

  latest = 3
  const polling = notifications.refresh()
  await flush()
  const detail = await notifications.open(1)
  assert.equal(detail.target.status, 'forbidden')
  assert.deepEqual(notifications.reminders, [])
  assert.ok(notifications.items.every(message => message.outcome === null && message.reason === null))

  reply({ cursor: 3, items: [original(3)], counts, has_more: false })
  await polling
  assert.deepEqual(notifications.reminders, [])
  assert.ok(notifications.items.every(message => !message.title.includes('内部模型') && message.reason === null))
})

test('未读状态报告失权后清除汇总和旧卡片，迟到的列表响应也只显示通用文案', async () => {
  const { notifications } = await start()
  let latest = 4
  let role = ['model_validation']
  let reply
  http.get = async url => url === '/notifications/unread'
    ? unread(3, latest, role)
    : new Promise(resolve => { reply = resolve })
  http.post = async (url, body) => body.mode === 'offline'
    ? { cursor: 4, items: [], counts: { ...counts, success: 1 }, has_more: false }
    : { cursor: 5, items: [item(5)], counts, has_more: false }
  await notifications.refresh()
  latest = 5
  await notifications.refresh()
  const loading = notifications.loadList()
  await flush()
  assert.equal(notifications.offlineSummaries.length, 1)
  assert.equal(notifications.reminders.length, 1)

  role = []
  await notifications.refresh()
  reply({ items: [{ ...item(4), reason: '内部模型' }], next_before_id: null })
  await loading
  assert.deepEqual(notifications.offlineSummaries, [])
  assert.deepEqual(notifications.reminders, [])
  assert.equal(notifications.items[0].title, '消息内容无权查看')
  assert.equal(notifications.items[0].reason, null)
})

test('离线汇总更新后已打开的空列表补读新消息，没有再新增时不重复读列表', async () => {
  const { notifications } = await start()
  let latest = 0
  let pages = 0
  http.get = async url => {
    if (url === '/notifications/unread') return unread(latest, latest)
    pages++
    return { items: latest ? [item(latest)] : [], next_before_id: null }
  }
  http.post = async () => ({
    cursor: latest, items: [], counts: { ...counts, success: latest }, has_more: false,
  })
  await notifications.refresh()
  await notifications.loadList()
  assert.deepEqual(notifications.items, [])

  latest = 1
  await notifications.refresh(true)
  await notifications.syncVisibleMessages()
  assert.deepEqual(notifications.items.map(message => message.id), [1])
  assert.equal(notifications.unreadCount, 1)
  await notifications.refresh()
  await notifications.syncVisibleMessages()
  assert.equal(pages, 2)
})

test('其他标签先领取提醒时补读最近明细，并保留已加载旧页及其继续查询位置', async () => {
  const { notifications } = await start()
  let latest = 8
  const cursors = []
  http.get = async (url, options) => {
    if (url === '/notifications/unread') return unread(2, latest)
    const before = options.params.before_id
    cursors.push(before)
    if (before === 7) return { items: [item(6), item(5)], next_before_id: 5 }
    if (before === 5) return { items: [item(4)], next_before_id: null }
    return latest === 8
      ? { items: [item(8), item(7)], next_before_id: 7 }
      : { items: [item(9), item(8)], next_before_id: 8 }
  }
  http.post = async () => ({ cursor: latest, items: [], counts, has_more: false })
  await notifications.refresh()
  await notifications.loadList()
  await notifications.loadList('older')
  latest = 9
  await notifications.refresh()
  await notifications.syncVisibleMessages()
  assert.deepEqual(notifications.items.map(message => message.id), [9, 8, 7, 6, 5])
  await notifications.loadList('older')
  assert.deepEqual(cursors, [undefined, 7, undefined, 5])
  assert.deepEqual(notifications.items.map(message => message.id), [9, 8, 7, 6, 5, 4])
})

test('另一页标读和清除旧页的消息后仍保留可读列表与分页', async () => {
  const { notifications } = await start()
  const time = '2027-01-02T00:00:00Z'
  let messages = [item(8), item(7), item(6)]
  http.get = async (url, options) => {
    if (url === '/notifications/unread') return {
      ...unread(messages.filter(message => message.read_at === null).length, 8), active_count: messages.length,
    }
    const before = options.params.before_id ?? Infinity
    const available = messages.filter(message => message.id < before)
    return { items: available.slice(0, 2), next_before_id: available.length > 2 ? available[1].id : null }
  }
  http.post = async () => ({ cursor: 8, items: [], counts, has_more: false })
  await notifications.refresh(false, true)
  await notifications.loadList()
  await notifications.loadList('older')

  messages = [item(8), item(7), { ...item(6), read_at: time }]
  await notifications.refresh(false, true)
  await notifications.syncVisibleMessages()
  assert.deepEqual(notifications.items.map(message => [message.id, message.read_at]), [[8, null], [7, null], [6, time]])

  messages = [item(8), item(7)]
  await notifications.refresh(false, true)
  await notifications.syncVisibleMessages()
  assert.deepEqual(notifications.items.map(message => message.id), [8, 7])
  assert.equal(notifications.nextPage, null)
})

test('两次轮询之间标读并清除旧消息时，新增未读也不会掩盖旧行已删除', async () => {
  const { notifications } = await start()
  let messages = [item(8), item(7), item(6)]
  http.get = async (url, options) => {
    if (url === '/notifications/unread') return {
      ...unread(messages.length, messages[0].id), active_count: messages.length,
    }
    const before = options.params.before_id ?? Infinity
    const available = messages.filter(message => message.id < before)
    return { items: available.slice(0, 2), next_before_id: available.length > 2 ? available[1].id : null }
  }
  http.post = async () => ({ cursor: messages[0].id, items: [], counts, has_more: false })
  await notifications.refresh(false, true)
  await notifications.loadList()
  await notifications.loadList('older')

  messages = [item(9), item(8), item(7)]
  await notifications.refresh(false, true)
  await notifications.syncVisibleMessages()
  assert.deepEqual(notifications.items.map(message => message.id), [9, 8, 7])

  messages = [item(9), item(8)]
  await notifications.refresh(false, true)
  await notifications.syncVisibleMessages()
  assert.deepEqual(notifications.items.map(message => message.id), [9, 8])
})

test('未打开消息列表时撤下别页已清的提醒，保留同时到达的新提醒', async () => {
  const { notifications } = await start()
  let latest = 0
  let active = 0
  let arrivals = []
  let resolvePage
  http.get = async url => url === '/notifications/unread'
    ? { ...unread(active, latest), active_count: active }
    : new Promise(resolve => { resolvePage = resolve })
  http.post = async () => ({ cursor: latest, items: arrivals, counts, has_more: false })
  await notifications.refresh()
  latest = 1
  active = 1
  arrivals = [item(1)]
  await notifications.refresh()
  assert.deepEqual(notifications.reminders, [item(1)])

  active = 0
  await notifications.refresh(false, true)
  const checking = notifications.syncVisibleMessages(false)
  await flush()
  latest = 2
  active = 1
  arrivals = [item(2)]
  await notifications.refresh(false, true)
  assert.equal(typeof resolvePage, 'function')
  resolvePage({ items: [], next_before_id: null })
  await checking
  assert.deepEqual(notifications.items, [])
  assert.deepEqual(notifications.reminders, [item(2)])
})

test('确认清除已读时，稍后返回的旧列表不会阻止未读首屏重新载入', async () => {
  const { notifications } = await start()
  const time = '2027-01-02T00:00:00Z'
  const unreadMessage = item(8)
  const readMessage = { ...item(7), read_at: time }
  let requests = 0
  let resolveOldPage
  http.get = async () => {
    requests++
    if (requests === 2) return new Promise(resolve => { resolveOldPage = resolve })
    const items = requests === 1 ? [unreadMessage, readMessage] : [unreadMessage]
    return { items, next_before_id: null }
  }
  http.delete = async () => ({ deleted_count: 1 })
  await notifications.loadList()
  const oldPage = notifications.loadList()
  await flush()
  await notifications.clearRead(time)
  await notifications.loadList()
  resolveOldPage({ items: [unreadMessage, readMessage], next_before_id: null })
  await oldPage
  assert.deepEqual(notifications.items, [unreadMessage])
})

test('从铃铛查看和关闭提醒不改变未读，清空已读显示数量且取消不提交', async t => {
  const { notifications, pinia } = await start()
  const time = '2026-12-25T00:00:00Z'
  const requests = []
  const newest = { ...item(6, 'failed'), title: '模型乙验证失败', reason: '验证超时' }
  let list = [{ ...item(5), title: '模型甲验证通过', read_at: time }]
  http.get = async url => {
    requests.push(url)
    if (url === '/tasks') return { items: [], total: 0, active_count: 0 }
    if (url.endsWith('/unread')) return unread(list[0].read_at === null ? 1 : 0, list[0].id)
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

  globalThis.document = Object.assign(new EventTarget(), { hidden: true, getElementById: () => null })
  globalThis.window = new EventTarget()
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  t.after(() => {
    delete globalThis.document
    delete globalThis.window
    delete globalThis.ResizeObserver
  })
  const { app, root } = await mountCenter(pinia)
  const button = label => nodes(root).find(node => node.tag === 'button' && textOf(node).trim() === label)
  const bell = () => nodes(root).find(node => node.tag === 'button' && node['aria-label'] === '消息与任务中心，1 条未读')
  try {
    assert.match(textOf(root), /模型乙验证失败.*验证超时.*查看原因/)
    const dismiss = nodes(root).find(node => node['aria-label'] === '稍后再看')
    dismiss.onClick({ stopPropagation() {}, preventDefault() {} })
    await flush()
    assert.doesNotMatch(textOf(root), /验证超时/)
    bell().onClick()
    await flush()
    const messageTab = nodes(root).find(node => node.tag === 'button' && node['aria-pressed'] === false && textOf(node).includes('个人消息'))
    messageTab.onClick()
    await flush()
    assert.match(textOf(root), /模型乙验证失败.*模型甲验证通过/)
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

test('抽屉任务详情能还原原业务入口，跳转后收起抽屉', async t => {
  const { pinia } = await start()
  const task = {
    id: 41, kind: 'binary_change', title: '两期影像对照', status: 'RUNNING', phase: 'RUNNING', revision: 1,
    created_at: '2026-12-25T00:00:00Z', updated_at: '2026-12-25T00:00:01Z', periods: null,
    queue_position: null, wait_reason: null, target: { kind: 'binary_change', id: '11ae331b' },
    failure_reason: null, retry_unavailable_reason: null, legacy_unverified: false,
  }
  http.get = async url => {
    if (url === '/tasks') return { items: [task], total: 1, active_count: 1 }
    assert.equal(url, '/tasks/41')
    return { ...task, attempts: [] }
  }
  globalThis.document = Object.assign(new EventTarget(), { hidden: true })
  globalThis.window = new EventTarget()
  globalThis.ResizeObserver = class { observe() {} disconnect() {} }
  t.after(() => {
    delete globalThis.document
    delete globalThis.window
    delete globalThis.ResizeObserver
  })
  const { app, root, router } = await mountCenter(pinia)
  const button = predicate => nodes(root).find(node => node.tag === 'button' && predicate(node))
  const bell = () => button(node => node['aria-label'] === '消息与任务中心，0 条未读')
  try {
    bell().onClick()
    await flush()
    button(node => textOf(node).includes('两期影像对照')).onClick()
    await flush()
    assert.match(textOf(root), /当前进度.*正在检测…/)
    await button(node => textOf(node).trim() === '回到原任务').onClick()
    assert.equal(router.currentRoute.value.fullPath, '/binary-change?task=41')
    assert.equal(bell()['aria-expanded'], false)
    assert.doesNotMatch(textOf(root), /立即查询|查看全部任务/)
  } finally {
    app.unmount()
  }
})
