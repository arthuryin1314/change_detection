import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from '@vue/compiler-sfc'
import { ElButton, ElForm, ElFormItem, ElInput, ElRadio, ElRadioGroup, ID_INJECTION_KEY } from 'element-plus'
import { createPinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import { createServer, transformWithEsbuild } from 'vite'
import { createRenderer, defineComponent, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'

test.before(() => { globalThis.MouseEvent = class MouseEvent extends Event {} })
test.after(() => { delete globalThis.MouseEvent })

const boundaryModules = {
  '\0account-role-messages': 'export const ElMessage = Object.assign(() => {}, { success() {}, error() {}, warning() {} }); export const ElMessageBox = {}',
  '\0account-role-request-router': 'export default { replace() {} }',
}

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  plugins: [{
    name: 'account-role-test',
    resolveId(id) {
      if (id in boundaryModules) return id
    },
    async load(id) {
      if (id in boundaryModules) return boundaryModules[id]
      if (id.endsWith('.vue')) {
        const { descriptor } = parse(await readFile(id, 'utf8'))
        const script = compileScript(descriptor, { id: 'account-role-test', inlineTemplate: true })
        return (await transformWithEsbuild(script.content, `${id}.ts`, { loader: 'ts' })).code
      }
    },
  }],
  resolve: {
    alias: [
      { find: 'element-plus', replacement: '\0account-role-messages' },
      { find: '@/router', replacement: '\0account-role-request-router' },
      { find: '@', replacement: fileURLToPath(new URL('../src', import.meta.url)) },
    ],
  },
  server: { middlewareMode: true, ws: false },
})
test.after(() => server.close())

const { default: request } = await server.ssrLoadModule('/src/utils/request.ts')
const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
const { default: SignUp } = await server.ssrLoadModule('/src/views/signUp/index.vue')
const { default: Login } = await server.ssrLoadModule('/src/views/login/index.vue')
const { default: Layout } = await server.ssrLoadModule('/src/views/layout/index.vue')
const { default: layoutRoute } = await server.ssrLoadModule('/src/router/modules/layout.ts')

function* descendants(node) {
  yield node
  for (const child of node.children ?? []) yield* descendants(child)
}

const renderer = createRenderer({
  createElement: tag => ({
    tag,
    children: [],
    listeners: {},
    addEventListener(event, handler) { this.listeners[event] = handler },
    removeEventListener(event) { delete this.listeners[event] },
    setAttribute(key, value) { this[key] = value },
    removeAttribute(key) { delete this[key] },
    querySelectorAll(selector) {
      assert.equal(selector, '[type=radio]')
      return [...descendants(this)].filter(node => node.type === 'radio')
    },
  }),
  createText: text => ({ text }),
  createComment: () => ({}),
  setText: (node, text) => { node.text = text },
  setElementText: (node, text) => { node.text = text },
  parentNode: node => node.parent,
  nextSibling: node => node.parent?.children[node.parent.children.indexOf(node) + 1] ?? null,
  patchProp(node, key, previous, value) {
    node[key] = value
    if (key === 'value') node._value = value
  },
  insert(node, parent, anchor = null) {
    if (node.parent) node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = parent
    parent.children.splice(anchor === null ? parent.children.length : parent.children.indexOf(anchor), 0, node)
  },
  remove(node) {
    node.parent.children.splice(node.parent.children.indexOf(node), 1)
    node.parent = null
  },
})

function textContent(node) {
  return (node.text ?? '') + (node.children ?? []).map(textContent).join('')
}

function find(root, predicate) {
  const node = [...descendants(root)].find(predicate)
  assert.ok(node, '页面应有对应控件')
  return node
}

async function fillInput(root, matchesInput, value) {
  const input = find(root, node => node.tag === 'input' && matchesInput(node))
  input.value = value
  await input.onInput({ target: input })
}

async function clickButton(root, label) {
  find(root, node => node.tag === 'button' && textContent(node).trim() === label).onClick(new MouseEvent('click'))
  await setImmediate()
  await nextTick()
}

async function mountPage(context, page, path, adapter, storedSession) {
  const root = { children: [] }
  const storage = new Map(storedSession ? [['users', JSON.stringify(storedSession)]] : [])
  const pinia = createPinia().use(createPersistedState({
    storage: {
      getItem(key) { return storage.get(key) ?? null },
      setItem(key, value) { storage.set(key, value) },
    },
  }))
  const emptyPage = { render: () => null }
  const router = createRouter({
    history: createMemoryHistory(),
    routes: page === RouterView
      ? [{
        ...layoutRoute,
        children: layoutRoute.children.map(route => route.path === '/database'
          ? { ...route, component: emptyPage }
          : route),
      }]
      : ['/', '/login', '/signup'].map(route => ({ path: route, component: emptyPage })),
  })
  const app = renderer.createApp(page)
  app.use(pinia).use(router)
  app.provide(ID_INJECTION_KEY, { prefix: 1, current: 0 })
  for (const [tag, component] of Object.entries({ ElButton, ElForm, ElFormItem, ElInput, ElRadio, ElRadioGroup })) {
    app.component(tag, component)
  }
  for (const tag of [
    'el-card', 'el-icon', 'el-menu', 'el-menu-item', 'el-sub-menu',
    'el-breadcrumb', 'el-breadcrumb-item', 'el-avatar', 'el-dropdown', 'el-dropdown-menu', 'el-dropdown-item',
  ]) {
    app.component(tag, (_, { attrs, slots }) => h(tag, attrs, [slots.title?.(), slots.default?.()]))
  }
  app.component('ElDialog', defineComponent({
    props: { modelValue: Boolean },
    emits: ['update:modelValue'],
    setup(props, { attrs, emit, slots }) {
      return () => props.modelValue ? h('el-dialog', attrs, [
        h('button', { 'aria-label': '关闭此对话框', onClick: () => emit('update:modelValue', false) }),
        slots.default?.(),
        slots.footer?.(),
      ]) : null
    },
  }))
  request.defaults.adapter = async config => ({
    status: 200, data: { data: await adapter(config) }, headers: {}, config,
  })
  await router.push(path)
  context.after(() => app.unmount())
  app.mount(root)
  return { root, router, store: useUsersStore(pinia) }
}

const password = 'test!pass9+#'

async function fillSignUp(root, { name, telNum, password }) {
  await fillInput(root, node => node.placeholder === '请输入用户名', name)
  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', password)
  await fillInput(root, node => node.placeholder === '请再次输入密码', password)
}

test('注册表单默认提交普通用户并直接保存注册会话', async context => {
  const payload = { name: '测试用户', telNum: '13800000001', password, is_admin: false }
  const userInfo = { id: 7, username: '测试用户', telNum: payload.telNum, is_admin: false }
  const requests = []
  const { root, router, store } = await mountPage(context, SignUp, '/signup', config => {
    requests.push([config.url, JSON.parse(config.data)])
    return { token: 'registration-token', userInfo }
  })

  await fillSignUp(root, payload)
  await clickButton(root, '注册完成')

  assert.deepEqual(requests, [['/users/register', payload]])
  assert.equal(store.token, 'registration-token')
  assert.deepEqual(store.userInfo, userInfo)
  assert.equal(router.currentRoute.value.path, '/')
})

test('选择管理员后真实注册表单提交该身份并保存管理员会话', async context => {
  const payload = { name: '测试管理员', telNum: '13800000002', password, is_admin: true }
  const userInfo = { id: 8, username: '测试管理员', telNum: payload.telNum, is_admin: true }
  const requests = []
  const { root, router, store } = await mountPage(context, SignUp, '/signup', config => {
    requests.push([config.url, JSON.parse(config.data)])
    return { token: 'admin-registration-token', userInfo }
  })

  const ordinaryLabel = find(root, node => node.tag === 'label' && textContent(node).trim() === '普通用户')
  const adminLabel = find(root, node => node.tag === 'label' && textContent(node).trim() === '管理员')
  const ordinaryRadio = find(ordinaryLabel, node => node.type === 'radio')
  const adminRadio = find(adminLabel, node => node.type === 'radio')
  assert.equal(ordinaryRadio.checked, true)
  assert.equal(adminRadio.checked, false)
  adminRadio.listeners.change()
  await nextTick()
  assert.equal(ordinaryRadio.checked, false)
  assert.equal(adminRadio.checked, true)

  await fillSignUp(root, payload)
  await clickButton(root, '注册完成')

  assert.deepEqual(requests, [['/users/register', payload]])
  assert.equal(store.token, 'admin-registration-token')
  assert.deepEqual(store.userInfo, userInfo)
  assert.equal(router.currentRoute.value.path, '/')
})

test('真实登录表单原样提交带特殊字符的密码并保存登录返回的身份', async context => {
  const payload = { telNum: '13800000002', password }
  const userInfo = { id: 8, username: '测试管理员', telNum: payload.telNum, is_admin: true }
  const requests = []
  const { root, router, store } = await mountPage(context, Login, '/login', config => {
    requests.push([config.url, JSON.parse(config.data)])
    return { token: 'login-token', userInfo }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', payload.telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', password)
  await clickButton(root, '登录')

  assert.deepEqual(requests, [['/users/login', payload]])
  assert.equal(store.token, 'login-token')
  assert.deepEqual(store.userInfo, userInfo)
  assert.equal(router.currentRoute.value.path, '/')
})

function profileAvatar(root) {
  return find(root, node => node.tag === 'button' && node['aria-label'] === '查看个人资料')
}

function assertAvatar(avatar, initial, isAdmin) {
  assert.equal(textContent(avatar).trim(), initial)
  assert.equal(avatar.class.includes('is-admin'), isAdmin)
  assert.equal([...descendants(avatar)].some(node => node.tag === 'svg'), isAdmin)
}

test('管理员头像立即从会话显示，刷新后采用服务端角色，普通用户资料身份只读', async context => {
  const cachedUser = { id: 8, username: 'Admin', telNum: '13800000002', is_admin: true }
  const info = Promise.withResolvers()
  const { root, store } = await mountPage(context, Layout, '/', config => {
    assert.equal(config.url, '/users/info')
    assert.equal(config.headers.Authorization, 'Bearer session-token')
    return info.promise
  }, { token: 'session-token', userInfo: cachedUser })

  const avatar = profileAvatar(root)
  assertAvatar(avatar, 'A', true)

  const user = { ...cachedUser, is_admin: false }
  info.resolve(user)
  await setImmediate()
  assert.deepEqual(store.userInfo, user)
  assertAvatar(avatar, 'A', false)

  await avatar.onClick()
  await nextTick()
  const dialog = find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
  assert.match(textContent(dialog), /身份[\s]*普通用户/)
  assert.equal([...descendants(dialog)].filter(node => node.tag === 'input').length, 2)
})

test('旧会话刷新后补全管理员身份，保存资料只提交用户名和手机号', async context => {
  const cachedUser = { id: 8, username: 'Admin', telNum: '13800000002' }
  const updatedProfile = { username: 'Updated', telNum: '13800000003' }
  const profileUpdates = []
  let user = { ...cachedUser, is_admin: true }
  const { root, store } = await mountPage(context, Layout, '/', config => {
    assert.equal(config.headers.Authorization, 'Bearer legacy-token')
    if (config.url === '/users/updateInfo') {
      profileUpdates.push(JSON.parse(config.data))
      user = { ...user, ...updatedProfile }
    } else {
      assert.equal(config.url, '/users/info')
    }
    return user
  }, { token: 'legacy-token', userInfo: cachedUser })

  const avatar = profileAvatar(root)
  assertAvatar(avatar, 'A', false)
  await setImmediate()
  assertAvatar(avatar, 'A', true)
  assert.deepEqual(store.userInfo, user)

  await avatar.onClick()
  await nextTick()
  const dialog = find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
  assert.match(textContent(dialog), /身份\s*管理员/)
  const fields = [...descendants(dialog)].filter(node => node.tag === 'input')
  assert.deepEqual(fields.map(input => input.value), [cachedUser.username, cachedUser.telNum])
  await fillInput(dialog, node => node === fields[0], updatedProfile.username)
  await fillInput(dialog, node => node === fields[1], updatedProfile.telNum)
  await clickButton(dialog, '确认')

  assert.deepEqual(profileUpdates, [updatedProfile])
  assert.deepEqual(store.userInfo, user)
  assertAvatar(avatar, 'U', true)
})

test('缓存管理员身份的普通用户直达用户管理页时返回影像数据管理', async context => {
  const cachedUser = { id: 8, username: 'Admin', telNum: '13800000002', is_admin: true }
  const { root, router } = await mountPage(context, RouterView, '/userManagement', config => {
    assert.equal(config.url, '/users/info')
    assert.equal(config.headers.Authorization, 'Bearer session-token')
    return { ...cachedUser, is_admin: false }
  }, { token: 'session-token', userInfo: cachedUser })

  await setImmediate()
  assert.equal(router.currentRoute.value.path, '/database')
  assert.doesNotMatch(textContent(root), /用户管理/)
})

test('被升级账号刷新后使用原有令牌显示管理员入口、皇冠和身份', async context => {
  const cachedUser = { id: 9, username: 'Member', telNum: '13800000003', is_admin: false }
  const info = Promise.withResolvers()
  const { root } = await mountPage(context, Layout, '/', config => {
    assert.equal(config.url, '/users/info')
    assert.equal(config.headers.Authorization, 'Bearer original-token')
    return info.promise
  }, { token: 'original-token', userInfo: cachedUser })

  assert.doesNotMatch(textContent(root), /用户管理/)
  assertAvatar(profileAvatar(root), 'M', false)

  info.resolve({ ...cachedUser, is_admin: true })
  await setImmediate()
  assert.match(textContent(root), /用户管理/)
  const avatar = profileAvatar(root)
  assertAvatar(avatar, 'M', true)
  await avatar.onClick()
  await nextTick()
  const dialog = find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
  assert.match(textContent(dialog), /身份\s*管理员/)
})

const managingAdmin = { id: 21, username: '当前管理员', telNum: '13800000021', is_admin: true }
const ownAccount = { id: 21, username: '当前管理员', is_admin: true }
const ordinaryAccount = { id: 22, username: '待升级账号', is_admin: false }
const adminSession = { token: 'admin-token', userInfo: managingAdmin }

test('进入用户管理期间更换会话时，迟到的旧资料不会覆盖新身份', async context => {
  const nextUser = { ...ordinaryAccount, telNum: '13800000022' }
  const guardRequestStarted = Promise.withResolvers()
  const previousProfile = Promise.withResolvers()
  let checkingAccess = false
  const { router, store } = await mountPage(context, RouterView, '/database', config => {
    if (config.url === '/users/manage') return [ownAccount, ordinaryAccount]
    assert.equal(config.url, '/users/info')
    assert.equal(config.headers.Authorization, 'Bearer admin-token')
    if (checkingAccess) {
      guardRequestStarted.resolve()
      return previousProfile.promise
    }
    return managingAdmin
  }, adminSession)

  await setImmediate()
  checkingAccess = true
  const navigation = router.push('/userManagement')
  await guardRequestStarted.promise
  store.token = 'next-token'
  store.userInfo = nextUser
  previousProfile.resolve(managingAdmin)
  await navigation

  assert.deepEqual(store.userInfo, nextUser)
  assert.equal(router.currentRoute.value.path, '/database')
})

async function selectRole(root, label) {
  const option = find(root, node => node.tag === 'label' && textContent(node).trim() === label)
  find(option, node => node.type === 'radio').listeners.change()
  await setImmediate()
}

function visibleAccounts(root) {
  const body = find(root, node => node.tag === 'tbody')
  return [...descendants(body)]
    .filter(node => node.tag === 'tr')
    .map(row => row.children.filter(node => node.tag === 'td').slice(0, 2).map(cell => textContent(cell).trim()))
}

test('管理员筛选全部、普通用户及管理员，全部和管理员列表均含本人', async context => {
  const requests = []
  const { root, router } = await mountPage(context, RouterView, '/userManagement', config => {
    if (config.url === '/users/info') return managingAdmin
    assert.equal(config.url, '/users/manage')
    assert.equal(config.method, 'get')
    assert.equal(config.headers.Authorization, 'Bearer admin-token')
    requests.push(config.params.role)
    return {
      all: [ownAccount, ordinaryAccount],
      user: [ordinaryAccount],
      admin: [ownAccount],
    }[config.params.role]
  }, adminSession)

  await setImmediate()
  assert.equal(router.currentRoute.value.path, '/userManagement')
  assert.deepEqual(visibleAccounts(root), [['当前管理员', '管理员'], ['待升级账号', '普通用户']])
  await selectRole(root, '普通用户')
  assert.deepEqual(visibleAccounts(root), [['待升级账号', '普通用户']])
  await selectRole(root, '管理员')
  assert.deepEqual(visibleAccounts(root), [['当前管理员', '管理员']])
  await selectRole(root, '全部')
  assert.deepEqual(visibleAccounts(root), [['当前管理员', '管理员'], ['待升级账号', '普通用户']])
  assert.deepEqual(requests, ['all', 'user', 'admin', 'all'])
})

test('取消或关闭升级确认不提交，确认后刷新列表并保留唯一账号', async context => {
  const promotions = []
  const accounts = [ownAccount, { ...ordinaryAccount }]
  const { root } = await mountPage(context, RouterView, '/userManagement', config => {
    if (config.url === '/users/info') return managingAdmin
    if (config.url === '/users/manage') {
      const role = config.params.role
      return accounts.filter(account => role === 'all' || account.is_admin === (role === 'admin'))
    }
    promotions.push([config.method, config.url, config.data])
    accounts[1].is_admin = true
    return null
  }, adminSession)

  await setImmediate()
  await selectRole(root, '普通用户')

  const findDialog = () => [...descendants(root)].find(node => node.tag === 'el-dialog')
  await clickButton(root, '升级为管理员')
  assert.match(textContent(findDialog()), /你确定要升级吗？/)
  await clickButton(findDialog(), '取消')
  assert.equal(findDialog(), undefined)
  assert.deepEqual(promotions, [])

  await clickButton(root, '升级为管理员')
  find(findDialog(), node => node['aria-label'] === '关闭此对话框').onClick()
  await nextTick()
  assert.equal(findDialog(), undefined)
  assert.deepEqual(promotions, [])
  assert.deepEqual(visibleAccounts(root), [['待升级账号', '普通用户']])

  await clickButton(root, '升级为管理员')
  await clickButton(findDialog(), '确认升级')
  assert.equal(findDialog(), undefined)
  assert.deepEqual(promotions, [['post', '/users/22/promote', undefined]])
  assert.match(textContent(root), /暂无符合条件的账号/)

  await selectRole(root, '全部')
  assert.deepEqual(visibleAccounts(root), [['当前管理员', '管理员'], ['待升级账号', '管理员']])
  assert.doesNotMatch(textContent(root), /升级为管理员/)
  await selectRole(root, '管理员')
  assert.deepEqual(visibleAccounts(root), [['当前管理员', '管理员'], ['待升级账号', '管理员']])
})
