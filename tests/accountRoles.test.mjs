import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { compileScript, parse } from '@vue/compiler-sfc'
import { AxiosError } from 'axios'
import { createPinia, setActivePinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import { createServer, transformWithEsbuild } from 'vite'
import { createRenderer, defineComponent, h, nextTick, watch } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'

test.before(() => {
  globalThis.MouseEvent = class MouseEvent extends Event {}
  globalThis.document = { activeElement: null }
})
test.after(() => {
  delete globalThis.MouseEvent
  delete globalThis.document
})

const boundaryModules = {
  '\0account-role-messages': `
    export const errors = []
    export const ElMessage = Object.assign(() => {}, {
      success() {}, error(message) { errors.push(message) }, warning() {},
    })
    export const ElMessageBox = {}
  `,
  '\0account-role-request-router': `
    let router
    export function bindRouter(value) { router = value }
    export default { replace(path) { return router.replace(path) } }
  `,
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
      { find: /^element-plus$/, replacement: '\0account-role-messages' },
      { find: /^async-validator$/, replacement: 'async-validator/dist-web/index.js' },
      { find: '@/router', replacement: '\0account-role-request-router' },
      { find: '@', replacement: fileURLToPath(new URL('../src', import.meta.url)) },
    ],
  },
  // Run the form through Vite so it gets the same async-validator export as the app.
  ssr: { noExternal: ['element-plus', 'async-validator'] },
  server: { middlewareMode: true, ws: false },
})
test.after(() => server.close())

const { ElButton } = await server.ssrLoadModule('element-plus/es/components/button/index.mjs')
const { ElForm, ElFormItem } = await server.ssrLoadModule('element-plus/es/components/form/index.mjs')
const { ElInput } = await server.ssrLoadModule('element-plus/es/components/input/index.mjs')
const { ElRadio, ElRadioGroup } = await server.ssrLoadModule('element-plus/es/components/radio/index.mjs')
const { ID_INJECTION_KEY } = await server.ssrLoadModule('element-plus/es/hooks/use-id/index.mjs')

const { errors, ElMessageBox } = await server.ssrLoadModule('\0account-role-messages')
const { bindRouter } = await server.ssrLoadModule('\0account-role-request-router')
const { default: request } = await server.ssrLoadModule('/src/utils/http/request.ts')
const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
const { default: SignUp } = await server.ssrLoadModule('/src/views/signUp/index.vue')
const { default: Login } = await server.ssrLoadModule('/src/views/login/index.vue')
const { default: Layout } = await server.ssrLoadModule('/src/views/layout/index.vue')
const { default: layoutRoute } = await server.ssrLoadModule('/src/router/modules/layout.ts')
const { default: loginRoute, forgotPasswordRouter } = await server.ssrLoadModule('/src/router/modules/login.ts')
const { default: ForgotPassword } = await server.ssrLoadModule('/src/views/forgotPassword/index.vue')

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
  const button = find(root, node => node.tag === 'button' && textContent(node).trim() === label)
  const event = new MouseEvent('click', { cancelable: true })
  button.onClick(event)
  if (button.type === 'submit' && !button.disabled && !event.defaultPrevented) {
    let form = button.parent
    while (form.tag !== 'form') form = form.parent
    form.onSubmit(new Event('submit', { cancelable: true }))
  }
  await setImmediate()
  await nextTick()
}

async function mountPage(context, page, path, adapter, storedSession) {
  errors.length = 0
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
      : [
        { path: '/', component: emptyPage },
        { ...loginRoute, component: Login },
        { path: '/signup', component: SignUp },
        { ...forgotPasswordRouter, component: ForgotPassword },
      ],
  })
  const app = renderer.createApp(page === Layout ? Layout : RouterView)
  app.use(pinia).use(router)
  bindRouter(router)
  app.provide(ID_INJECTION_KEY, { prefix: 1, current: 0 })
  for (const [tag, component] of Object.entries({ ElButton, ElForm, ElFormItem, ElInput, ElRadio, ElRadioGroup })) {
    app.component(tag, component)
  }
  for (const tag of [
    'el-card', 'el-icon', 'el-menu', 'el-menu-item', 'el-sub-menu',
    'el-breadcrumb', 'el-breadcrumb-item', 'el-avatar', 'el-dropdown', 'el-dropdown-menu', 'el-dropdown-item',
  ]) {
    app.component(tag, (_, { attrs, slots }) => h(tag, attrs, [slots.title?.(), slots.default?.(), slots.dropdown?.()]))
  }
  app.component('ElDialog', defineComponent({
    props: { modelValue: Boolean },
    emits: ['close', 'update:modelValue'],
    setup(props, { attrs, emit, slots }) {
      watch(() => props.modelValue, visible => {
        if (!visible) {
          emit('close')
          emit('update:modelValue', false)
        }
      })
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
  return { root, router, storage, pinia, store: useUsersStore(pinia) }
}

const password = 'test!pass9+#'
const legacyPassword = ' ' + 'legacy!'.repeat(4) + ' '

async function fillSignUp(root, { name, telNum, password, confirmPassword = password }) {
  await fillInput(root, node => node.placeholder === '请输入用户名', name)
  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', password)
  await fillInput(root, node => node.placeholder === '请再次输入密码', confirmPassword)
}

async function fillRegistrationCode(root, value) {
  await fillInput(root, node => node['aria-label'] === '短信验证码', value)
}

function registrationError(config, status, message, data) {
  return new AxiosError(message, undefined, config, undefined, { status, data: { message, data }, config })
}

const newPasswordHint = '6～20 位，须包含英文字母和数字，字母大小写均可。'

test('注册发码校验手机号，显示响应中的脱敏号码和签名，并按服务端时间恢复重发', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const requests = []
  const { root } = await mountPage(context, SignUp, '/signup', config => {
    requests.push([config.method, config.url, config.params, JSON.parse(config.data)])
    return { request_id: 'sms-request', masked_phone: '138****5678', sign: '测试签名', retry_after: 2 }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', '12012345678')
  await clickButton(root, '获取验证码')
  assert.deepEqual(requests, [])
  const invalid = find(root, node => typeof node.class === 'string' && node.class.includes('is-error'))
  assert.ok(find(invalid, node => node.tag === 'input' && node.placeholder === '请输入手机号'))

  await fillInput(root, node => node.placeholder === '请输入手机号', '13812345678')
  await clickButton(root, '获取验证码')
  assert.deepEqual(requests, [['post', '/users/register/sms', undefined, { telNum: '13812345678' }]])
  assert.match(textContent(root), /验证码已发送至 138\*\*\*\*5678，请留意【测试签名】发送的短信。/)
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '2 秒后重发').disabled, true)
  context.mock.timers.tick(1000)
  await nextTick()
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '1 秒后重发').disabled, true)
  context.mock.timers.tick(1000)
  await nextTick()
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '重新获取').disabled, false)
})

test('发送期间可改号，切回原号码也不会恢复旧请求的状态', async context => {
  let finishOldSend
  const oldSend = new Promise(resolve => { finishOldSend = resolve })
  const phones = []
  const { root } = await mountPage(context, SignUp, '/signup', config => {
    assert.equal(config.url, '/users/register/sms')
    const phone = JSON.parse(config.data).telNum
    phones.push(phone)
    if (phones.length === 1) return oldSend
    return { request_id: 'sms-current', masked_phone: '138****0002', sign: '本次签名', retry_after: 9 }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000002')
  await clickButton(root, '获取验证码')
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '获取验证码').disabled, true)
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '123456')
  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000003')
  await nextTick()
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '')
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '获取验证码').disabled, false)

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000002')
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '654321')
  finishOldSend({ request_id: 'sms-stale', masked_phone: '138****0002', sign: '旧签名', retry_after: 99 })
  await setImmediate()
  await nextTick()
  assert.deepEqual(phones, ['13800000002', '13800000002'])
  assert.match(textContent(root), /本次签名/)
  assert.doesNotMatch(textContent(root), /旧签名|99 秒/)
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '654321')
})

test('频控拒绝重发时提示等待并保留原验证码，真正的重发失败后清空旧请求再恢复重试', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  let sends = 0
  const { root } = await mountPage(context, SignUp, '/signup', config => {
    assert.equal(config.url, '/users/register/sms')
    sends += 1
    if (sends === 2) {
      throw registrationError(config, 429, '请等待倒计时结束后重试', { error_code: 'wait', retry_after: 2 })
    }
    if (sends === 3) {
      throw registrationError(config, 503, '短信验证暂时不可用，请稍后重试', { error_code: 'unavailable', retry_after: 1 })
    }
    return { request_id: `sms-${sends}`, masked_phone: '138****0001', sign: '测试签名', retry_after: 0 }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000001')
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '012345')
  await clickButton(root, '重新获取')
  assert.match(textContent(root), /请等待倒计时结束后重试/)
  assert.match(textContent(root), /验证码已发送至/)
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '012345')
  await clickButton(root, '2 秒后重发')
  assert.equal(sends, 2)
  context.mock.timers.tick(2000)
  await nextTick()
  assert.doesNotMatch(textContent(root), /请等待倒计时结束后重试/)
  await clickButton(root, '重新获取')
  assert.match(textContent(root), /短信验证暂时不可用，请稍后重试/)
  assert.doesNotMatch(textContent(root), /验证码已发送至/)
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '')
  await clickButton(root, '1 秒后重发')
  assert.equal(sends, 3)
  context.mock.timers.tick(1000)
  await nextTick()
  assert.match(textContent(root), /短信验证暂时不可用，请稍后重试/)
  await clickButton(root, '重新获取')
  assert.equal(sends, 4)
  assert.match(textContent(root), /验证码已发送至/)
  assert.doesNotMatch(textContent(root), /短信验证暂时不可用/)
})

test('真实注册表单拒绝不符合新密码规则或确认不一致，并持续显示规则', async context => {
  const requests = []
  const { root, router } = await mountPage(context, SignUp, '/signup', config => {
    if (config.url === '/users/register/sms') {
      return { request_id: 'sms-request', masked_phone: '138****0001', sign: '测试签名', retry_after: 0 }
    }
    requests.push(config.url)
    return {}
  })

  assert.ok(textContent(root).includes(newPasswordHint))
  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000001')
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '012345')
  for (const [password, confirmPassword, invalidField] of [
    ['a1!' + 'b'.repeat(18), undefined, '请输入密码'],
    ['a1!bc', undefined, '请输入密码'],
    ['abcdef', undefined, '请输入密码'],
    ['123456', undefined, '请输入密码'],
    ['abcdef1', 'abcdef2', '请再次输入密码'],
  ]) {
    await fillSignUp(root, { name: '测试用户', telNum: '13800000001', password, confirmPassword })
    await clickButton(root, '注册完成')
    assert.deepEqual(requests, [], `应拦截 ${password.length} 位的当前测试样本`)
    assert.equal(router.currentRoute.value.path, '/signup')
    const invalid = find(root, node => typeof node.class === 'string' && node.class.includes('is-error'))
    assert.ok(find(invalid, node => node.tag === 'input' && node.placeholder === invalidField))
    assert.ok(textContent(root).includes(newPasswordHint))
  }
})

for (const [label, password] of [
  ['6 位全小写字母和数字', 'abcde1'],
  ['20 位全大写字母和数字', 'A'.repeat(19) + '1'],
  ['含扩展 Unicode 字符的 20 位密码', 'a1' + '😀'.repeat(18)],
]) {
  test(`真实注册表单接受${label}，确认密码不随请求提交`, async context => {
    const payload = { name: '测试用户', telNum: '13800000001', password, is_admin: false }
    const requests = []
    const { root } = await mountPage(context, SignUp, '/signup', config => {
      if (config.url === '/users/register/sms') {
        return { request_id: 'sms-request', masked_phone: '138****0001', sign: '测试签名', retry_after: 0 }
      }
      requests.push([config.url, JSON.parse(config.data)])
      return {}
    })

    await fillSignUp(root, payload)
    await clickButton(root, '获取验证码')
    await fillRegistrationCode(root, '012345')
    await clickButton(root, '注册完成')

    assert.deepEqual(requests, [['/users/register', { ...payload, request_id: 'sms-request', code: '012345' }]])
  })
}

test('注册需要当前手机号的短信请求及六位验证码，默认以普通用户自动登录', async context => {
  const payload = { name: '测试用户', telNum: '13800000001', password, is_admin: false }
  const userInfo = { id: 7, username: '测试用户', telNum: payload.telNum, is_admin: false, phone_verified: true }
  const requests = []
  const { root, router, storage, store } = await mountPage(context, SignUp, '/signup', config => {
    if (config.url === '/users/register/sms') {
      return { request_id: 'sms-request', masked_phone: '138****0001', sign: '测试签名', retry_after: 2 }
    }
    requests.push([config.url, config.params, JSON.parse(config.data)])
    return { token: 'registration-token', userInfo }
  })

  await fillSignUp(root, payload)
  await fillRegistrationCode(root, '012345')
  await clickButton(root, '注册完成')
  assert.match(textContent(root), /请先获取短信验证码/)
  assert.deepEqual(requests, [])

  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '01234x')
  await clickButton(root, '注册完成')
  assert.match(textContent(root), /请输入 6 位数字验证码/)
  assert.deepEqual(requests, [])

  await fillRegistrationCode(root, '012345')
  await clickButton(root, '注册完成')

  assert.deepEqual(requests, [['/users/register', undefined, { ...payload, request_id: 'sms-request', code: '012345' }]])
  assert.equal(store.token, 'registration-token')
  assert.deepEqual(store.userInfo, userInfo)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: 'registration-token', userInfo })
  assert.equal(router.currentRoute.value.fullPath, '/')
})

test('验证码输错时可用原请求纠正，已消费失败时须重新发码才能注册', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const payload = { name: '测试用户', telNum: '13800000001', password, is_admin: false }
  const userInfo = { id: 7, username: '测试用户', telNum: payload.telNum, is_admin: false, phone_verified: true }
  const submissions = []
  let sends = 0
  let failFirstAttempt
  const firstAttempt = new Promise((_, reject) => { failFirstAttempt = reject })
  let firstConfig
  const { root, router, store } = await mountPage(context, SignUp, '/signup', config => {
    if (config.url === '/users/register/sms') {
      sends += 1
      return { request_id: `sms-${sends}`, masked_phone: '138****0001', sign: '测试签名', retry_after: 1 }
    }
    const { request_id, code } = JSON.parse(config.data)
    submissions.push([request_id, code])
    if (submissions.length === 1) {
      firstConfig = config
      return firstAttempt
    }
    if (submissions.length === 2) {
      throw registrationError(config, 409, '注册失败，请重新获取验证码', { error_code: 'reapply' })
    }
    return { token: 'registration-token', userInfo }
  })

  await fillSignUp(root, payload)
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '111111')
  await clickButton(root, '注册完成')
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '注册完成').disabled, true)
  await clickButton(root, '注册完成')
  assert.deepEqual(submissions, [['sms-1', '111111']])
  failFirstAttempt(registrationError(firstConfig, 400, '验证码不正确，请核对后重试', { error_code: 'incorrect_code' }))
  await setImmediate()
  await nextTick()
  assert.match(textContent(root), /验证码不正确，请核对后重试/)
  assert.ok(textContent(root).includes(newPasswordHint))
  assert.equal(store.token, null)

  await fillRegistrationCode(root, '222222')
  await clickButton(root, '注册完成')
  assert.deepEqual(submissions, [['sms-1', '111111'], ['sms-1', '222222']])
  assert.match(textContent(root), /注册失败，请重新获取验证码/)
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '')
  assert.doesNotMatch(textContent(root), /验证码已发送至/)
  await fillRegistrationCode(root, '222222')
  await clickButton(root, '注册完成')
  assert.equal(submissions.length, 2)
  assert.equal(router.currentRoute.value.path, '/signup')

  context.mock.timers.tick(1000)
  await nextTick()
  await clickButton(root, '重新获取')
  await fillRegistrationCode(root, '333333')
  await clickButton(root, '注册完成')
  assert.deepEqual(submissions.at(-1), ['sms-2', '333333'])
  assert.deepEqual(store.userInfo, userInfo)
  assert.equal(router.currentRoute.value.path, '/')
})

test('提交后离开注册页，迟到的成功响应不会写入会话或覆盖新页面', async context => {
  const payload = { name: '测试用户', telNum: '13800000001', password, is_admin: false }
  let finishRegistration
  const pendingRegistration = new Promise(resolve => { finishRegistration = resolve })
  const { root, router, storage, store } = await mountPage(context, SignUp, '/signup', config => {
    if (config.url === '/users/register/sms') {
      return { request_id: 'sms-request', masked_phone: '138****0001', sign: '测试签名', retry_after: 0 }
    }
    assert.equal(config.url, '/users/register')
    return pendingRegistration
  })

  await fillSignUp(root, payload)
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '012345')
  await clickButton(root, '注册完成')
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '注册完成').disabled, true)
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '重新获取').disabled, true)
  await router.push('/login')
  await nextTick()
  finishRegistration({
    token: 'registration-token',
    userInfo: { id: 7, username: '测试用户', telNum: payload.telNum, is_admin: false, phone_verified: true },
  })
  await setImmediate()

  assert.equal(store.token, null)
  assert.equal(storage.get('users'), undefined)
  assert.equal(router.currentRoute.value.path, '/login')
})

test('管理员注册取消或关闭后恢复普通用户并保留表单，重新选择并确认后才注册', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const decision = Promise.withResolvers()
  ElMessageBox.confirm = context.mock.fn(() => decision.promise)
  context.after(() => { delete ElMessageBox.confirm })
  const payload = { name: '测试管理员', telNum: '13800000002', password, is_admin: true }
  const userInfo = { id: 8, username: '测试管理员', telNum: payload.telNum, is_admin: true, phone_verified: true }
  const requests = []
  const { root, router, store } = await mountPage(context, SignUp, '/signup', config => {
    if (config.url === '/users/register/sms') {
      return { request_id: 'admin-sms-request', masked_phone: '138****0002', sign: '测试签名', retry_after: 60 }
    }
    requests.push([config.url, JSON.parse(config.data)])
    return { token: 'admin-registration-token', userInfo }
  })

  const ordinaryLabel = find(root, node => node.tag === 'label' && textContent(node).trim() === '普通用户')
  const adminLabel = find(root, node => node.tag === 'label' && textContent(node).trim() === '成为管理员')
  const ordinaryRadio = find(ordinaryLabel, node => node.type === 'radio')
  const adminRadio = find(adminLabel, node => node.type === 'radio')
  assert.equal(ordinaryRadio.checked, true)
  assert.equal(adminRadio.checked, false)
  adminRadio.listeners.change()
  await nextTick()
  assert.equal(ordinaryRadio.checked, false)
  assert.equal(adminRadio.checked, true)

  await fillSignUp(root, payload)
  await clickButton(root, '获取验证码')
  await clickButton(root, '注册完成')
  assert.equal(ElMessageBox.confirm.mock.callCount(), 0)
  await fillRegistrationCode(root, '012345')
  for (const action of ['cancel', 'close']) {
    ElMessageBox.confirm.mock.mockImplementationOnce(() => Promise.reject(action))
    await clickButton(root, '注册完成')
    assert.deepEqual(requests, [])
    assert.equal(router.currentRoute.value.path, '/signup')
    assert.equal(ordinaryRadio.checked, true)
    assert.equal(adminRadio.checked, false)
    adminRadio.listeners.change()
    await nextTick()
  }
  context.mock.timers.tick(1000)
  await clickButton(root, '注册完成')
  assert.match(textContent(root), /59 秒后重发/)
  assert.equal(ElMessageBox.confirm.mock.callCount(), 3)
  assert.equal(ElMessageBox.confirm.mock.calls.at(-1).arguments[0], '您即将注册成管理员，是否确认？')
  assert.deepEqual(requests, [])
  decision.resolve('confirm')
  await setImmediate()

  assert.deepEqual(requests, [['/users/register', { ...payload, request_id: 'admin-sms-request', code: '012345' }]])
  assert.equal(store.token, 'admin-registration-token')
  assert.deepEqual(store.userInfo, userInfo)
  assert.equal(router.currentRoute.value.path, '/')
})

test('未验证账号无需验证码，原样提交旧密码并保留登录身份和验证状态', async context => {
  const payload = { telNum: '13800000002', password: legacyPassword }
  const userInfo = { id: 8, username: '测试管理员', telNum: payload.telNum, is_admin: true, phone_verified: false }
  const requests = []
  const { root, router, store } = await mountPage(context, Login, '/login', config => {
    requests.push([config.url, config.params, JSON.parse(config.data)])
    return { token: 'login-token', userInfo }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', payload.telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', payload.password)
  await clickButton(root, '登录')

  assert.deepEqual(requests, [['/users/login', undefined, payload]])
  assert.equal(store.token, 'login-token')
  assert.deepEqual(store.userInfo, userInfo)
  assert.equal(router.currentRoute.value.path, '/')
})

const recoverySmsReceipt = Object.freeze({
  request_id: 'sms-1', masked_phone: '138****0021', sign: '找回签名', retry_after: 0,
})
const recoveryAuthorization = Object.freeze({ reset_token: 'test-authorization', expires_in: 300 })

test('匿名用户从登录页打开找回密码，沿用可编辑号码并保留登录与注册入口', async context => {
  const { root, router } = await mountPage(context, Login, '/login', () => {
    assert.fail('打开找回密码无需请求 API')
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000021')
  for (const label of ['登录', '注册']) {
    assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === label).disabled, false)
  }

  await clickButton(root, '忘记密码？')
  assert.equal(router.currentRoute.value.fullPath, '/forgot-password')
  const phone = find(root, node => node.tag === 'input' && node.placeholder === '请输入手机号')
  assert.equal(phone.value, '13800000021')
  assert.equal(phone.disabled, false)
  assert.match(textContent(root), /验证身份.*修改密码/)
})

test('找回密码只为格式正确的手机号发码，使用统一脱敏提示与服务端重发时间', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const requests = []
  const { root } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    requests.push([config.method, config.url, JSON.parse(config.data)])
    return { ...recoverySmsReceipt, request_id: 'recovery-sms', retry_after: 2 }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', '12000000021')
  await clickButton(root, '获取验证码')
  const invalid = find(root, node => typeof node.class === 'string' && node.class.includes('is-error'))
  assert.ok(find(invalid, node => node.tag === 'input' && node.placeholder === '请输入手机号'))
  assert.deepEqual(requests, [])

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000021')
  await clickButton(root, '获取验证码')
  assert.deepEqual(requests, [['post', '/users/resetPassword/sms', { telNum: '13800000021' }]])
  assert.match(textContent(root), /若 138\*\*\*\*0021 已绑定并验证，请留意【找回签名】发送的短信。/)
  await clickButton(root, '2 秒后重发')
  assert.equal(requests.length, 1)

  context.mock.timers.tick(2000)
  await nextTick()
  await clickButton(root, '重新获取')
  assert.equal(requests.length, 2)
})

test('找回密码先核验当前请求，输错可纠正，已消费的结果必须重新发码', async context => {
  const checks = []
  let sends = 0
  const { root, store, router } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    assert.equal(config.headers.Authorization, undefined)
    if (config.url === '/users/resetPassword/sms') {
      return { ...recoverySmsReceipt, request_id: `sms-${++sends}` }
    }
    assert.equal(config.url, '/users/resetPassword/verify')
    assert.equal(config.method, 'post')
    checks.push(JSON.parse(config.data))
    if (checks.length === 1) throw registrationError(config, 400, '验证码错误', { error_code: 'incorrect_code' })
    if (checks.length === 2) {
      throw registrationError(config, 400, '登录过期，请重新申请验证码', { error_code: 'reapply' })
    }
    return recoveryAuthorization
  }, { token: 'old-session', userInfo: { id: 1 } })

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000021')
  await clickButton(root, '下一步')
  assert.match(textContent(root), /请先获取短信验证码/)
  assert.equal(checks.length, 0)

  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, 'abc')
  await clickButton(root, '下一步')
  assert.match(textContent(root), /请输入 6 位数字验证码/)
  assert.equal(checks.length, 0)

  await fillRegistrationCode(root, '000001')
  await clickButton(root, '下一步')
  assert.match(textContent(root), /验证码错误/)
  await fillRegistrationCode(root, '000002')
  await clickButton(root, '下一步')
  assert.match(textContent(root), /请重新申请验证码/)
  assert.equal(store.token, 'old-session')
  assert.equal(router.currentRoute.value.path, '/forgot-password')
  assert.deepEqual(errors, [])

  await fillRegistrationCode(root, '000002')
  await clickButton(root, '下一步')
  assert.equal(checks.length, 2)
  await clickButton(root, '重新获取')
  await fillRegistrationCode(root, '000003')
  await clickButton(root, '下一步')
  assert.deepEqual(checks, [
    { telNum: '13800000021', request_id: 'sms-1', code: '000001' },
    { telNum: '13800000021', request_id: 'sms-1', code: '000002' },
    { telNum: '13800000021', request_id: 'sms-2', code: '000003' },
  ])
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '修改密码')
})

async function verifyRecovery(root, phone = '13800000021') {
  await fillInput(root, node => node.placeholder === '请输入手机号', phone)
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '000003')
  await clickButton(root, '下一步')
}

async function fillResetPassword(root, password, confirmation = password) {
  await fillInput(root, node => node.placeholder === '请输入新密码', password)
  await fillInput(root, node => node.placeholder === '请再次输入新密码', confirmation)
}

test('找回密码校验两次输入并防止重复提交，仅保存成功后才能主动返回登录', async context => {
  const pending = Promise.withResolvers()
  const requests = []
  const { root, router, store, storage } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    if (config.url === '/users/resetPassword/sms') return recoverySmsReceipt
    if (config.url === '/users/resetPassword/verify') return recoveryAuthorization
    requests.push([config.method, config.url, JSON.parse(config.data)])
    return pending.promise
  })

  await verifyRecovery(root)
  assert.ok(textContent(root).includes(newPasswordHint))
  assert.doesNotMatch(textContent(root), /原密码/)
  await fillResetPassword(root, 'abcde1', 'ABCDE1')
  await clickButton(root, '确认修改')
  assert.equal(requests.length, 0)

  const password = ' aB3!cD '
  await fillResetPassword(root, password)
  const first = find(root, node => node.tag === 'input' && node.placeholder === '请输入新密码')
  const second = find(root, node => node.tag === 'input' && node.placeholder === '请再次输入新密码')
  for (const [input, other] of [[first, second], [second, first]]) {
    const eye = find(input.parent, node => node.class?.includes('el-input__password'))
    assert.equal(input.type, 'password')
    eye.onClick(new MouseEvent('click'))
    await nextTick()
    assert.equal(input.type, 'text')
    assert.equal(other.type, 'password')
    eye.onClick(new MouseEvent('click'))
    await nextTick()
    assert.equal(input.type, 'password')
  }

  await clickButton(root, '确认修改')
  await clickButton(root, '确认修改')
  assert.deepEqual(requests, [
    ['put', '/users/resetPassword', { telNum: '13800000021', reset_token: 'test-authorization', password }],
  ])
  assert.doesNotMatch(textContent(root), /请使用新密码重新登录/)
  pending.resolve(null)
  await setImmediate()
  await nextTick()

  assert.match(textContent(root), /密码修改成功.*请使用新密码重新登录/)
  assert.equal(router.currentRoute.value.fullPath, '/forgot-password')
  assert.equal(store.token, null)
  assert.equal(storage.has('users'), false)
  await clickButton(root, '返回登录')
  assert.equal(router.currentRoute.value.fullPath, '/login')
  assert.equal(find(root, node => node.tag === 'input' && node.placeholder === '请输入密码').value, '')
})

test('找回密码收到非契约的 HTTP 200 回包时可重试，收到保存回执后才显示成功', async context => {
  const { root } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    if (config.url === '/users/resetPassword/sms') return recoverySmsReceipt
    assert.equal(config.url, '/users/resetPassword/verify')
    return recoveryAuthorization
  })
  const verifyAdapter = request.defaults.adapter
  const responses = [
    { data: '<!doctype html><title>Proxy</title>', contentType: 'text/html' },
    { data: { code: 200 }, contentType: 'application/json' },
    { data: 'null', contentType: 'application/json' },
    { data: { code: 200, data: false }, contentType: 'application/json' },
    { data: { code: 200, message: '密码重置成功，请重新登录', data: null }, contentType: 'application/json' },
  ]
  let saves = 0
  request.defaults.adapter = async config => {
    if (config.url !== '/users/resetPassword') return verifyAdapter(config)
    assert.equal(config.method, 'put')
    const { data, contentType } = responses[saves++]
    return { status: 200, data, headers: { 'content-type': contentType }, config }
  }

  await verifyRecovery(root)
  await fillResetPassword(root, 'Example1')
  for (let attempt = 1; attempt < responses.length; attempt += 1) {
    await clickButton(root, '确认修改')
    assert.equal(saves, attempt)
    assert.doesNotMatch(textContent(root), /密码修改成功/)
    assert.match(textContent(root), /修改密码失败，请重试/)
    assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '修改密码')
  }
  await clickButton(root, '确认修改')
  assert.equal(saves, responses.length)
  assert.match(textContent(root), /密码修改成功.*请使用新密码重新登录/)
})

test('找回授权从核验成功后独立计时，到期不退出已有登录，改号清除旧提示', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const session = { token: 'current-session', userInfo: { id: 8, telNum: '13800000021' } }
  const { root, router, storage } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    if (config.url === '/users/resetPassword/sms') {
      return { ...recoverySmsReceipt, retry_after: 60 }
    }
    assert.equal(config.url, '/users/resetPassword/verify')
    return recoveryAuthorization
  }, session)

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000021')
  await clickButton(root, '获取验证码')
  context.mock.timers.tick(290_000)
  await fillRegistrationCode(root, '000003')
  await clickButton(root, '下一步')

  context.mock.timers.tick(11_000)
  await nextTick()
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '修改密码')
  await fillResetPassword(root, 'Example1')

  context.mock.timers.tick(289_000)
  await nextTick()
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '验证身份')
  assert.match(textContent(root), /重置授权已过期，请重新获取验证码并验证/)
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '')
  assert.doesNotMatch(textContent(root), /请使用新密码重新登录/)
  assert.equal(router.currentRoute.value.path, '/forgot-password')
  assert.deepEqual(JSON.parse(storage.get('users')), session)
  assert.deepEqual(errors, [])
  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000022')
  await nextTick()
  assert.doesNotMatch(textContent(root), /重置授权已过期/)
})

test('找回密码复用新密码长度、英文字母和数字规则，合规密码提交时保持原样', async context => {
  const submitted = []
  const { root } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    if (config.url === '/users/resetPassword/sms') return recoverySmsReceipt
    if (config.url === '/users/resetPassword/verify') return recoveryAuthorization
    submitted.push(JSON.parse(config.data).password)
    throw registrationError(config, 500, '修改密码暂未完成，请重试')
  })

  await verifyRecovery(root)
  for (const invalid of ['abcd1', 'Ab1' + '!'.repeat(18), 'abcdef!', '123456!']) {
    await fillResetPassword(root, invalid)
    await clickButton(root, '确认修改')
    assert.equal(submitted.length, 0)
  }

  const valid = ['abcde1', 'ABCDE1', 'Ab1' + '!'.repeat(17)]
  for (const password of valid) {
    await fillResetPassword(root, password)
    await clickButton(root, '确认修改')
  }
  assert.deepEqual(submitted, valid)
})

test('旧密码及网络失败可重试，服务端拒绝过期授权后须重新核验并保留登录', async context => {
  let sends = 0
  const submitted = []
  const session = { token: 'current-session', userInfo: { id: 8, telNum: '13800000021' } }
  const { root, router, storage } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    assert.equal(config.headers.Authorization, undefined)
    if (config.url === '/users/resetPassword/sms') {
      return { ...recoverySmsReceipt, request_id: `sms-${++sends}` }
    }
    if (config.url === '/users/resetPassword/verify') {
      return { ...recoveryAuthorization, reset_token: `test-authorization-${sends}` }
    }
    submitted.push(JSON.parse(config.data).reset_token)
    if (submitted.length === 1) throw registrationError(config, 400, '新密码不能与旧密码相同')
    if (submitted.length === 2) throw new AxiosError('Network Error', 'ERR_NETWORK', config)
    if (submitted.length === 3) {
      throw registrationError(config, 400, '请重新获取短信验证码', { error_code: 'reapply' })
    }
    return null
  }, session)

  await verifyRecovery(root)
  await fillResetPassword(root, 'PreviousExample1')
  await clickButton(root, '确认修改')
  assert.match(textContent(root), /新密码不能与旧密码相同/)
  assert.doesNotMatch(textContent(root), /密码修改成功/)
  await fillResetPassword(root, 'NextExample2')
  await clickButton(root, '确认修改')
  assert.match(textContent(root), /修改密码失败，请重试/)
  assert.doesNotMatch(textContent(root), /密码修改成功/)
  await clickButton(root, '确认修改')
  assert.match(textContent(root), /请重新获取短信验证码/)
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '验证身份')
  assert.deepEqual(JSON.parse(storage.get('users')), session)
  assert.equal(router.currentRoute.value.path, '/forgot-password')
  assert.deepEqual(errors, [])

  await clickButton(root, '重新获取')
  await fillRegistrationCode(root, '000003')
  await clickButton(root, '下一步')
  assert.equal(find(root, node => node.tag === 'input' && node.placeholder === '请输入新密码').value, '')
  await fillResetPassword(root, 'NextExample2')
  await clickButton(root, '确认修改')
  assert.match(textContent(root), /密码修改成功/)
  assert.deepEqual(submitted, ['test-authorization-1', 'test-authorization-1', 'test-authorization-1', 'test-authorization-2'])
})

test('返回验证或重新进入找回密码页都不能使用上一次的授权', async context => {
  const { root, router, storage } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    if (config.url === '/users/resetPassword/sms') return recoverySmsReceipt
    assert.equal(config.url, '/users/resetPassword/verify')
    return recoveryAuthorization
  })

  await verifyRecovery(root)
  await fillResetPassword(root, 'Example1')
  await clickButton(root, '返回')
  assert.equal(find(root, node => node.tag === 'input' && node.placeholder === '请输入手机号').value, '13800000021')
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '')
  await clickButton(root, '下一步')
  assert.match(textContent(root), /请先获取短信验证码/)

  await clickButton(root, '重新获取')
  await fillRegistrationCode(root, '000003')
  await clickButton(root, '下一步')
  await router.push('/login')
  await router.push('/forgot-password')
  await nextTick()
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '验证身份')
  assert.equal(router.currentRoute.value.fullPath, '/forgot-password')
  assert.equal(storage.has('users'), false)
})

test('找回发码可在频控和服务故障后重试，改号后丢弃迟到的发码回执', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const stale = Promise.withResolvers()
  const sends = []
  const { root } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    assert.equal(config.url, '/users/resetPassword/sms')
    sends.push(JSON.parse(config.data).telNum)
    if (sends.length === 1) return stale.promise
    if (sends.length === 2) {
      throw registrationError(config, 429, '请等待后重试', { error_code: 'wait', retry_after: 1 })
    }
    if (sends.length === 3) throw registrationError(config, 503, '短信服务暂不可用')
    return { request_id: 'sms-current', masked_phone: '138****0022', sign: '当前签名', retry_after: 0 }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000021')
  await clickButton(root, '获取验证码')
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '000021')
  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000022')
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '')
  await clickButton(root, '获取验证码')
  assert.match(textContent(root), /请等待后重试/)
  await clickButton(root, '1 秒后重发')
  assert.equal(sends.length, 2)
  context.mock.timers.tick(1_000)
  await nextTick()
  await clickButton(root, '重新获取')
  assert.match(textContent(root), /短信服务暂不可用/)
  await clickButton(root, '重新获取')
  assert.match(textContent(root), /当前签名/)
  assert.doesNotMatch(textContent(root), /请等待后重试|短信服务暂不可用/)
  stale.resolve({ request_id: 'sms-stale', masked_phone: '138****0021', sign: '过期反馈', retry_after: 99 })
  await setImmediate()
  await nextTick()
  assert.doesNotMatch(textContent(root), /过期反馈|99 秒/)
  assert.deepEqual(sends, ['13800000021', '13800000022', '13800000022', '13800000022'])
})

test('重新进入找回并填写新号码后，迟到的旧核验结果不能进入修改密码', async context => {
  const previousPhone = '13800000021'
  const currentPhone = '13800000022'
  const previousVerification = Promise.withResolvers()
  const verifications = []
  const { root } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    const payload = JSON.parse(config.data)
    if (config.url === '/users/resetPassword/sms') {
      return payload.telNum === previousPhone ? recoverySmsReceipt : {
        request_id: 'current-request', masked_phone: '138****0022', sign: '当前签名', retry_after: 0,
      }
    }
    assert.equal(config.url, '/users/resetPassword/verify')
    verifications.push(payload)
    return payload.telNum === previousPhone ? previousVerification.promise : recoveryAuthorization
  })

  await verifyRecovery(root, previousPhone)
  assert.deepEqual(verifications, [{ telNum: previousPhone, request_id: 'sms-1', code: '000003' }])
  await clickButton(root, '返回登录')
  await fillInput(root, node => node.placeholder === '请输入手机号', currentPhone)
  await clickButton(root, '忘记密码？')
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '000004')

  previousVerification.resolve({ ...recoveryAuthorization, reset_token: 'obsolete-authorization' })
  await setImmediate()
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '验证身份')
  assert.match(textContent(root), /若 138\*\*\*\*0022 已绑定并验证，请留意【当前签名】/)
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '000004')

  await clickButton(root, '下一步')
  assert.deepEqual(verifications[1], { telNum: currentPhone, request_id: 'current-request', code: '000004' })
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '修改密码')
})

test('重置成功后两份旧登录会话各自访问受保护资源时清理并返回登录', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000021', is_admin: false, phone_verified: true }
  const protectedReads = []
  let changed = false
  function adapter(config) {
    if (config.url === '/users/info') {
      protectedReads.push(config.headers.Authorization)
      if (changed) throw registrationError(config, 401, '登录已过期')
      return account
    }
    if (config.url === '/users/resetPassword/sms') return recoverySmsReceipt
    if (config.url === '/users/resetPassword/verify') return recoveryAuthorization
    assert.equal(config.url, '/users/resetPassword')
    changed = true
    return null
  }

  const first = await mountPage(context, Layout, '/', adapter, { token: 'old-one', userInfo: account })
  await setImmediate()
  const second = await mountPage(context, Layout, '/', adapter, { token: 'old-two', userInfo: account })
  await setImmediate()
  assert.deepEqual(protectedReads, ['Bearer old-one', 'Bearer old-two'])

  const recovery = await mountPage(context, ForgotPassword, '/forgot-password', adapter)
  await verifyRecovery(recovery.root)
  await fillResetPassword(recovery.root, 'Example1')
  await clickButton(recovery.root, '确认修改')
  assert.equal(first.store.token, 'old-one')
  assert.equal(second.store.token, 'old-two')

  for (const session of [first, second]) {
    setActivePinia(session.pinia)
    bindRouter(session.router)
    await assert.rejects(request.get('/users/info'))
    await setImmediate()
    assert.equal(session.router.currentRoute.value.path, '/login')
    assert.equal(session.store.token, null)
    assert.deepEqual(JSON.parse(session.storage.get('users')), { token: null, userInfo: null })
  }
  assert.deepEqual(protectedReads, ['Bearer old-one', 'Bearer old-two', 'Bearer old-one', 'Bearer old-two'])
  assert.deepEqual(errors, ['登录已过期，请重新登录', '登录已过期，请重新登录'])
})

test('重置后用新密码登录，旧会话迟到的 401 保留新的登录状态', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000021', is_admin: false, phone_verified: true }
  const previousSession = { token: 'old-session', userInfo: account }
  const currentSession = { token: 'new-session', userInfo: account }
  const oldRequestStarted = Promise.withResolvers()
  const replyToOldRequest = Promise.withResolvers()
  let resetCompleted = false
  const { root, router, store, storage } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    switch (config.url) {
    case '/users/info':
      oldRequestStarted.resolve(config.headers.Authorization)
      return replyToOldRequest.promise.then(() => { throw registrationError(config, 401, '登录已过期') })
    case '/users/resetPassword/sms': return recoverySmsReceipt
    case '/users/resetPassword/verify': return recoveryAuthorization
    case '/users/resetPassword':
      resetCompleted = true
      return null
    case '/users/login':
      assert.ok(resetCompleted)
      assert.deepEqual(JSON.parse(config.data), { telNum: account.telNum, password })
      return currentSession
    default: assert.fail(`意外的请求 ${config.url}`)
    }
  }, previousSession)

  const pendingProfileRead = assert.rejects(request.get('/users/info'), { message: '登录已过期' })
  assert.equal(await oldRequestStarted.promise, 'Bearer old-session')
  await verifyRecovery(root, account.telNum)
  await fillResetPassword(root, password)
  await clickButton(root, '确认修改')
  await clickButton(root, '返回登录')
  await fillInput(root, node => node.placeholder === '请输入手机号', account.telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', password)
  await clickButton(root, '登录')
  assert.deepEqual({ token: store.token, userInfo: store.userInfo }, currentSession)

  replyToOldRequest.resolve()
  await pendingProfileRead
  await setImmediate()
  assert.equal(router.currentRoute.value.path, '/')
  assert.deepEqual(JSON.parse(storage.get('users')), currentSession)
  assert.deepEqual(errors, [])
})

function profileAvatar(root) {
  return find(root, node => node.tag === 'button' && node['aria-label'] === '查看个人资料')
}

function passwordDialog(root) {
  return [...descendants(root)].find(node => node.tag === 'el-dialog' && node.title === '修改密码')
}

async function openProfileDialog(root) {
  await profileAvatar(root).onClick()
  await nextTick()
  return find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
}

async function openPasswordDialog(root) {
  const menu = find(root, node => node.tag === 'el-dropdown')
  const item = find(menu, node => node.tag === 'el-dropdown-item' && textContent(node).trim() === '修改密码')
  await menu.onCommand(item.command)
  await nextTick()
  const dialog = passwordDialog(root)
  assert.ok(dialog)
  return dialog
}

function formField(dialog, label) {
  const fieldLabel = find(dialog, node => node.tag === 'label' && textContent(node).trim() === label)
  return node => node.id === fieldLabel.for
}

async function openPhoneChange(root, profile) {
  await clickButton(profile, '更换手机号')
  return find(root, node => node.tag === 'el-dialog' && node.title === '更换登录手机号')
}

test('未验证旧号使用原密码和新号验证码换号，继续使用原账号且保留未保存的用户名', async context => {
  const account = { id: 8, username: 'Before', telNum: '13800000002', is_admin: true, phone_verified: false }
  const updated = { ...account, telNum: '13900000003', phone_verified: true }
  const requests = []
  const { root, router, storage, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    const payload = JSON.parse(config.data)
    requests.push([config.method, config.url, config.params, payload])
    assert.equal(config.headers.Authorization, 'Bearer session-token')
    if (config.url === '/users/changePhone/sms') {
      return { request_id: 'phone-proof', masked_phone: '139****0003', sign: '换号签名', retry_after: 60 }
    }
    return updated
  }, { token: 'session-token', userInfo: account })
  await setImmediate()
  const profile = await openProfileDialog(root)
  await fillInput(profile, formField(profile, '用户名'), 'Draft')
  const dialog = await openPhoneChange(root, profile)
  await fillInput(dialog, formField(dialog, '新手机号'), updated.telNum)
  await clickButton(dialog, '获取验证码')
  assert.match(textContent(dialog), /验证码已发送至 139\*\*\*\*0003，请留意【换号签名】发送的短信。/)
  await fillInput(dialog, formField(dialog, '当前密码'), legacyPassword)
  await fillInput(dialog, formField(dialog, '短信验证码'), '012345')
  await clickButton(dialog, '确认更换')

  assert.deepEqual(requests, [
    ['post', '/users/changePhone/sms', undefined, { telNum: updated.telNum }],
    ['put', '/users/changePhone', undefined, { telNum: updated.telNum, oldPassword: legacyPassword, request_id: 'phone-proof', code: '012345' }],
  ])
  assert.equal(router.currentRoute.value.fullPath, '/')
  assert.deepEqual(store.userInfo, updated)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: 'session-token', userInfo: updated })
  const visibleProfile = find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
  assert.equal(find(visibleProfile, formField(visibleProfile, '用户名')).value, 'Draft')
  assert.equal(find(visibleProfile, formField(visibleProfile, '手机号')).value, updated.telNum)
  assert.match(textContent(visibleProfile), /已验证/)
  assert.doesNotMatch(textContent(root), /当前密码|换号签名/)
})

test('已验证账号换号失败时保留原绑定，错误密码和验证码可更正，已消费的结果必须重发', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: true }
  const telNum = '13900000003'
  const updated = { ...account, telNum }
  const attempts = []
  let sent = 0
  const { root, router, storage, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    if (config.url === '/users/changePhone/sms') {
      assert.deepEqual(JSON.parse(config.data), { telNum })
      return { request_id: `proof-${++sent}`, masked_phone: '139****0003', sign: '换号签名', retry_after: 0 }
    }
    assert.equal(config.url, '/users/changePhone')
    const payload = JSON.parse(config.data)
    attempts.push(payload)
    if (payload.oldPassword !== legacyPassword) {
      throw registrationError(config, 400, '当前密码不正确')
    }
    if (payload.code !== '012345') {
      throw registrationError(config, 400, '验证码错误，请重新输入', { error_code: 'incorrect_code' })
    }
    if (payload.request_id === 'proof-1') {
      throw registrationError(config, 500, '更换失败，请重新获取验证码', { error_code: 'reapply' })
    }
    return updated
  }, { token: 'session-token', userInfo: account })
  await setImmediate()
  const dialog = await openPhoneChange(root, await openProfileDialog(root))
  const passwordField = formField(dialog, '当前密码')
  const codeField = formField(dialog, '短信验证码')

  await fillInput(dialog, formField(dialog, '新手机号'), telNum)
  await fillInput(dialog, passwordField, 'wrong')
  await fillInput(dialog, codeField, '999999')
  await clickButton(dialog, '确认更换')
  assert.equal(attempts.length, 0)
  assert.match(textContent(dialog), /请先获取短信验证码/)

  await clickButton(dialog, '获取验证码')
  await fillInput(dialog, codeField, '999999')
  await clickButton(dialog, '确认更换')
  assert.match(textContent(dialog), /当前密码不正确/)
  assert.equal(find(dialog, codeField).value, '999999')
  assert.deepEqual(store.userInfo, account)

  await fillInput(dialog, passwordField, legacyPassword)
  await clickButton(dialog, '确认更换')
  assert.match(textContent(dialog), /验证码错误，请重新输入/)
  assert.doesNotMatch(textContent(dialog), /当前密码不正确/)
  assert.equal(find(dialog, codeField).value, '999999')

  await fillInput(dialog, codeField, '012345')
  await clickButton(dialog, '确认更换')
  assert.match(textContent(dialog), /更换失败，请重新获取验证码/)
  assert.doesNotMatch(textContent(dialog), /换号签名/)
  assert.equal(find(dialog, codeField).value, '')
  await clickButton(dialog, '确认更换')
  assert.equal(attempts.length, 3)
  assert.equal(router.currentRoute.value.fullPath, '/')
  assert.deepEqual(JSON.parse(storage.get('users')), { token: 'session-token', userInfo: account })
  assert.deepEqual(errors, [])

  await clickButton(dialog, '重新获取')
  await fillInput(dialog, codeField, '012345')
  await clickButton(dialog, '确认更换')
  assert.equal(attempts.length, 4)
  assert.deepEqual(attempts[3], { telNum, oldPassword: legacyPassword, request_id: 'proof-2', code: '012345' })
  assert.deepEqual(store.userInfo, updated)
})

test('换号只为有效且未占用的新号码发码，按服务端等待时间恢复重试', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: true }
  const sent = []
  const { root } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    assert.equal(config.url, '/users/changePhone/sms')
    const { telNum } = JSON.parse(config.data)
    sent.push(telNum)
    if (sent.length === 1) throw registrationError(config, 409, '该手机号已被占用，请更换手机号')
    if (sent.length === 2) {
      throw registrationError(config, 429, '请等待倒计时结束后重试', { error_code: 'wait', retry_after: 2 })
    }
    return { request_id: 'current-proof', masked_phone: '139****0004', sign: '换号签名', retry_after: 3 }
  }, { token: 'session-token', userInfo: account })
  await setImmediate()
  const dialog = await openPhoneChange(root, await openProfileDialog(root))
  const phoneField = formField(dialog, '新手机号')
  await fillInput(dialog, phoneField, '123')
  await clickButton(dialog, '获取验证码')
  assert.equal(sent.length, 0)
  const invalid = find(dialog, node => typeof node.class === 'string' && node.class.includes('is-error'))
  assert.ok(find(invalid, phoneField))

  await fillInput(dialog, phoneField, '13900000003')
  await clickButton(dialog, '获取验证码')
  assert.match(textContent(dialog), /该手机号已被占用，请更换手机号/)
  await fillInput(dialog, phoneField, '13900000004')
  assert.doesNotMatch(textContent(dialog), /已被占用/)
  await clickButton(dialog, '获取验证码')
  assert.match(textContent(dialog), /请等待倒计时结束后重试/)
  await clickButton(dialog, '2 秒后重发')
  assert.deepEqual(sent, ['13900000003', '13900000004'])
  context.mock.timers.tick(2000)
  await nextTick()
  assert.doesNotMatch(textContent(dialog), /请等待倒计时结束后重试/)
  await clickButton(dialog, '重新获取')
  assert.match(textContent(dialog), /验证码已发送至 139\*\*\*\*0004，请留意【换号签名】/)
  assert.match(textContent(dialog), /3 秒后重发/)
  assert.deepEqual(sent, ['13900000003', '13900000004', '13900000004'])
})

test('换号改填号码或取消时清空验证码，迟到的发码响应不会写入当前表单', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: true }
  const beforeEdit = Promise.withResolvers()
  const beforeCancel = Promise.withResolvers()
  const sent = []
  const { root, storage } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    assert.equal(config.url, '/users/changePhone/sms')
    sent.push(JSON.parse(config.data).telNum)
    if (sent.length === 1) return beforeEdit.promise
    return beforeCancel.promise
  }, { token: 'session-token', userInfo: account })
  await setImmediate()
  const profile = await openProfileDialog(root)
  await fillInput(profile, formField(profile, '用户名'), 'Draft')
  const dialog = await openPhoneChange(root, profile)
  const phoneField = formField(dialog, '新手机号')
  const codeField = formField(dialog, '短信验证码')
  await fillInput(dialog, phoneField, '13900000003')
  await clickButton(dialog, '获取验证码')
  await clickButton(dialog, '获取验证码')
  assert.deepEqual(sent, ['13900000003'])

  await fillInput(dialog, codeField, '012345')
  await fillInput(dialog, phoneField, '13900000004')
  assert.equal(find(dialog, codeField).value, '')
  await clickButton(dialog, '获取验证码')
  assert.deepEqual(sent, ['13900000003', '13900000004'])
  beforeEdit.resolve({ request_id: 'stale', masked_phone: '139****0003', sign: '旧签名', retry_after: 5 })
  await setImmediate()
  assert.doesNotMatch(textContent(dialog), /旧签名|5 秒后重发/)

  await fillInput(dialog, formField(dialog, '当前密码'), legacyPassword)
  await clickButton(dialog, '取消')
  assert.equal(find(profile, formField(profile, '用户名')).value, 'Draft')
  assert.doesNotMatch(textContent(root), /当前密码/)
  const reopened = await openPhoneChange(root, profile)
  beforeCancel.resolve({ request_id: 'canceled', masked_phone: '139****0004', sign: '已取消签名', retry_after: 8 })
  await setImmediate()
  for (const label of ['新手机号', '当前密码', '短信验证码']) {
    assert.equal(find(reopened, formField(reopened, label)).value, '')
  }
  assert.doesNotMatch(textContent(reopened), /已取消签名|8 秒后重发/)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: 'session-token', userInfo: account })
})

test('换号提交中不可重复提交或取消，收到 401 后按既有流程清除会话并回登录页', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: true }
  const pending = Promise.withResolvers()
  const submissions = []
  const { root, router, storage, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    if (config.url === '/users/changePhone/sms') {
      return { request_id: 'phone-proof', masked_phone: '139****0003', sign: '换号签名', retry_after: 0 }
    }
    assert.equal(config.url, '/users/changePhone')
    submissions.push(config)
    return pending.promise
  }, { token: 'expired-token', userInfo: account })
  await setImmediate()
  const dialog = await openPhoneChange(root, await openProfileDialog(root))
  await fillInput(dialog, formField(dialog, '新手机号'), '13900000003')
  await clickButton(dialog, '获取验证码')
  await fillInput(dialog, formField(dialog, '当前密码'), legacyPassword)
  await fillInput(dialog, formField(dialog, '短信验证码'), '012345')
  await clickButton(dialog, '确认更换')
  await clickButton(dialog, '确认更换')
  await clickButton(dialog, '取消')
  assert.equal(submissions.length, 1)
  assert.equal(find(dialog, formField(dialog, '当前密码')).disabled, true)
  assert.equal(find(dialog, node => node.tag === 'button' && textContent(node).trim() === '重新获取').disabled, true)
  assert.equal(find(root, node => node.tag === 'el-dialog' && node.title === '更换登录手机号'), dialog)

  pending.reject(registrationError(submissions[0], 401, '登录过期'))
  await setImmediate()
  assert.deepEqual(errors, ['登录已过期，请重新登录'])
  assert.equal(router.currentRoute.value.fullPath, '/login')
  assert.equal(store.userInfo, null)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: null, userInfo: null })
  assert.doesNotMatch(textContent(root), /当前密码|换号签名/)
})

async function fillPasswordChange(dialog, { oldPassword, password, confirmPassword = password }) {
  await fillInput(dialog, formField(dialog, '原密码'), oldPassword)
  await fillInput(dialog, formField(dialog, '新密码'), password)
  await fillInput(dialog, formField(dialog, '确认新密码'), confirmPassword)
}

test('个人菜单改密原样提交历史原密码与新密码，成功后清除持久会话并返回登录', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false }
  const session = { token: 'session-token', userInfo: account }
  const updates = []
  const { root, router, storage, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    assert.equal(config.headers.Authorization, 'Bearer session-token')
    updates.push([config.method, config.url, config.params, JSON.parse(config.data)])
    return null
  }, session)

  const dialog = await openPasswordDialog(root)
  const oldPassword = legacyPassword
  const password = 'New!12' + 'x'.repeat(14)
  await fillPasswordChange(dialog, { oldPassword, password })
  await clickButton(dialog, '确认')

  assert.deepEqual(updates, [['put', '/users/updatePassword', undefined, { oldPassword, password }]])
  assert.equal(passwordDialog(root), undefined)
  assert.equal(router.currentRoute.value.fullPath, '/login')
  assert.equal(store.token, null)
  assert.equal(store.userInfo, null)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: null, userInfo: null })
})

test('菜单改密要求原密码、检查新密码长度和确认值，关闭后清空表单', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false }
  const requests = []
  const { root } = await mountPage(context, Layout, '/', config => {
    if (config.url !== '/users/info') requests.push(config.url)
    return account
  }, { token: 'session-token', userInfo: account })

  const dialog = await openPasswordDialog(root)
  const newInput = find(dialog, formField(dialog, '新密码'))
  const hint = find(dialog, node => node.id === newInput['aria-describedby'])
  assert.equal(textContent(hint), newPasswordHint)

  for (const [values, invalidField] of [
    [{ oldPassword: '', password: 'New!12' }, '原密码'],
    [{ oldPassword: legacyPassword, password: 'Ab1!x' }, '新密码'],
    [{ oldPassword: legacyPassword, password: 'Ab1' + '!'.repeat(18) }, '新密码'],
    [{ oldPassword: legacyPassword, password: 'New!12', confirmPassword: 'New!13' }, '确认新密码'],
  ]) {
    await fillPasswordChange(dialog, values)
    await clickButton(dialog, '确认')
    assert.deepEqual(requests, [])
    const invalid = find(dialog, node => typeof node.class === 'string' && node.class.includes('is-error'))
    assert.ok(find(invalid, formField(dialog, invalidField)))
    assert.equal(textContent(hint), newPasswordHint)
  }

  find(dialog, node => node['aria-label'] === '关闭此对话框').onClick()
  await nextTick()
  assert.equal(passwordDialog(root), undefined)
  const reopened = await openPasswordDialog(root)
  for (const label of ['原密码', '新密码', '确认新密码']) {
    assert.equal(find(reopened, formField(reopened, label)).value, '')
  }
})

test('个人菜单改密被服务端拒绝后保留登录和表单，可修正后再次提交', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false }
  const session = { token: 'session-token', userInfo: account }
  const currentPassword = 'Valid!1'
  const newPassword = 'New!12'
  const pending = Promise.withResolvers()
  let attempts = 0
  const { root, router, storage, store } = await mountPage(context, Layout, '/', async config => {
    if (config.url === '/users/info') return account
    assert.equal(config.url, '/users/updatePassword')
    assert.equal(config.headers.Authorization, 'Bearer session-token')
    attempts++
    if (attempts === 1) await pending.promise
    const { oldPassword, password } = JSON.parse(config.data)
    if (oldPassword !== currentPassword || password === currentPassword) {
      const [status, detail] = oldPassword !== currentPassword
        ? [400, '旧密码错误']
        : [422, '新密码不能与旧密码相同']
      throw new AxiosError('请求失败', undefined, config, undefined, {
        status, data: { detail }, headers: {}, config,
      })
    }
    return null
  }, session)

  const dialog = await openPasswordDialog(root)
  const invalidAttempts = [
    ['Wrong!1', newPassword, '旧密码错误'],
    [currentPassword, currentPassword, '新密码不能与旧密码相同'],
  ]
  for (const [oldPassword, password, message] of invalidAttempts) {
    await fillPasswordChange(dialog, { oldPassword, password })
    await clickButton(dialog, '确认')
    const confirm = find(dialog, node => node.tag === 'button' && textContent(node).trim() === '确认')
    if (attempts === 1) {
      assert.equal(confirm.disabled, true)
      await clickButton(dialog, '确认')
      assert.equal(attempts, 1)
      pending.resolve()
      await setImmediate()
    }
    assert.equal(confirm.disabled, false)
    assert.equal(errors.at(-1), message)
    assert.equal(passwordDialog(root), dialog)
    assert.ok(find(dialog, formField(dialog, '原密码')).value === oldPassword)
    assert.ok(find(dialog, formField(dialog, '新密码')).value === password)
    assert.equal(router.currentRoute.value.path, '/')
    assert.deepEqual({ token: store.token, userInfo: store.userInfo }, session)
    assert.deepEqual(JSON.parse(storage.get('users')), session)
  }

  await fillPasswordChange(dialog, { oldPassword: currentPassword, password: newPassword })
  await clickButton(dialog, '确认')
  assert.equal(attempts, 3)
  assert.equal(errors.length, 2)
  assert.equal(router.currentRoute.value.path, '/login')
})

function assertAvatar(avatar, initial, isAdmin) {
  assert.equal(textContent(avatar).trim(), initial)
  assert.equal(avatar.class.includes('is-admin'), isAdmin)
  assert.equal([...descendants(avatar)].some(node => node.tag === 'svg'), isAdmin)
}

test('资料刷新采用服务端的身份和手机号，普通用户看到只读手机号及未验证状态', async context => {
  const cachedUser = { id: 8, username: 'Admin', telNum: '13800000002', is_admin: true, phone_verified: true }
  const info = Promise.withResolvers()
  const { root, store } = await mountPage(context, Layout, '/', config => {
    assert.equal(config.url, '/users/info')
    assert.equal(config.headers.Authorization, 'Bearer session-token')
    return info.promise
  }, { token: 'session-token', userInfo: cachedUser })

  const avatar = profileAvatar(root)
  assertAvatar(avatar, 'A', true)

  const user = { ...cachedUser, telNum: '13800000003', is_admin: false, phone_verified: false }
  info.resolve(user)
  await setImmediate()
  assert.deepEqual(store.userInfo, user)
  assertAvatar(avatar, 'A', false)

  await avatar.onClick()
  await nextTick()
  const dialog = find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
  assert.match(textContent(dialog), /身份[\s]*普通用户/)
  assert.equal([...descendants(dialog)].filter(node => node.tag === 'input').length, 2)
  const phoneInput = find(dialog, formField(dialog, '手机号'))
  assert.equal(phoneInput.value, user.telNum)
  assert.equal(phoneInput.readonly, true)
  const verification = find(dialog, node => node.id === phoneInput['aria-describedby'])
  assert.equal(textContent(verification).trim(), '未验证')
})

test('旧会话补全管理员身份和已验证状态，改名后采用服务器返回的当前绑定', async context => {
  const cachedUser = { id: 8, username: 'Admin', telNum: '13800000002' }
  const updatedProfile = { username: 'Updated' }
  const profileUpdates = []
  const account = { ...cachedUser, is_admin: true, phone_verified: true }
  const updatedAccount = { ...account, ...updatedProfile, telNum: '13800000003', phone_verified: false }
  const { root, storage, store } = await mountPage(context, Layout, '/', config => {
    assert.equal(config.headers.Authorization, 'Bearer legacy-token')
    if (config.url === '/users/updateInfo') {
      profileUpdates.push(JSON.parse(config.data))
      return updatedAccount
    }
    assert.equal(config.url, '/users/info')
    return account
  }, { token: 'legacy-token', userInfo: cachedUser })

  const avatar = profileAvatar(root)
  assertAvatar(avatar, 'A', false)
  await setImmediate()
  assertAvatar(avatar, 'A', true)
  assert.deepEqual(store.userInfo, account)

  await avatar.onClick()
  await nextTick()
  const dialog = find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
  assert.match(textContent(dialog), /身份\s*管理员/)
  const fields = [...descendants(dialog)].filter(node => node.tag === 'input')
  assert.deepEqual(fields.map(input => input.value), [cachedUser.username, cachedUser.telNum])
  assert.match(textContent(dialog), /已验证/)
  await fillInput(dialog, node => node === fields[0], updatedProfile.username)
  await clickButton(dialog, '确认')

  assert.deepEqual(profileUpdates, [updatedProfile])
  assert.deepEqual(store.userInfo, updatedAccount)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: 'legacy-token', userInfo: updatedAccount })
  assertAvatar(avatar, 'U', true)

  await avatar.onClick()
  await nextTick()
  const reopened = find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
  assert.deepEqual([...descendants(reopened)].filter(node => node.tag === 'input').map(input => input.value), [
    updatedAccount.username,
    updatedAccount.telNum,
  ])
  assert.match(textContent(reopened), /未验证/)
})

test('资料提交防重，保存失败可重试，改密和资料各自清理自己的草稿', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: false }
  const pending = Promise.withResolvers()
  const updates = []
  const { root, store } = await mountPage(context, Layout, '/', async config => {
    if (config.url === '/users/info') return account
    assert.equal(config.url, '/users/updateInfo')
    updates.push(JSON.parse(config.data))
    if (updates.length === 1) {
      await pending.promise
      throw new AxiosError('请求失败', undefined, config, undefined, {
        status: 409, data: { detail: '用户名已存在' }, headers: {}, config,
      })
    }
    return { ...account, ...updates.at(-1) }
  }, { token: 'session-token', userInfo: account })
  await setImmediate()

  const abandoned = await openProfileDialog(root)
  await fillInput(abandoned, formField(abandoned, '用户名'), 'Abandoned')
  find(abandoned, node => node['aria-label'] === '关闭此对话框').onClick()
  await nextTick()

  const password = await openPasswordDialog(root)
  await fillPasswordChange(password, { oldPassword: legacyPassword, password: 'New!12' })
  await clickButton(password, '取消')
  const dialog = await openProfileDialog(root)
  const nameInput = find(dialog, formField(dialog, '用户名'))
  assert.equal(nameInput.value, account.username)
  await fillInput(dialog, formField(dialog, '用户名'), 'Taken')

  await clickButton(dialog, '确认')
  const cancel = find(dialog, node => node.tag === 'button' && textContent(node).trim() === '取消')
  const submit = find(dialog, node => node.tag === 'button' && textContent(node).trim() === '确认')
  assert.equal(cancel.disabled, true)
  assert.equal(submit.disabled, true)
  await clickButton(dialog, '确认')
  assert.deepEqual(updates, [{ username: 'Taken' }])
  pending.resolve()
  await setImmediate()

  assert.equal(errors.at(-1), '用户名已存在')
  assert.equal(nameInput.value, 'Taken')
  assert.equal(cancel.disabled, false)
  assert.equal(submit.disabled, false)
  assert.deepEqual(store.userInfo, account)
  await fillInput(dialog, formField(dialog, '用户名'), 'Updated')
  await clickButton(dialog, '确认')
  assert.deepEqual(updates, [{ username: 'Taken' }, { username: 'Updated' }])
  assert.equal(store.userInfo.username, 'Updated')

  const reopened = await openPasswordDialog(root)
  for (const label of ['原密码', '新密码', '确认新密码']) {
    assert.equal(find(reopened, formField(reopened, label)).value, '')
  }
})

test('刷新资料完成前无法改名，首次读取失败后可在弹窗重试', async context => {
  const cached = { id: 8, username: 'Cached', telNum: '13800000002', is_admin: false, phone_verified: true }
  const current = { ...cached, username: 'Current', telNum: '13800000003', phone_verified: false }
  const pending = Promise.withResolvers()
  const requests = []
  const { root } = await mountPage(context, Layout, '/', async config => {
    requests.push(config.url)
    if (requests.length === 1) {
      await pending.promise
      throw new AxiosError('请求失败', undefined, config, undefined, {
        status: 503, data: { detail: '暂时无法读取资料' }, headers: {}, config,
      })
    }
    return current
  }, { token: 'session-token', userInfo: cached })
  const dialog = await openProfileDialog(root)
  const username = find(dialog, formField(dialog, '用户名'))
  assert.equal(username.disabled, true)
  assert.doesNotMatch(textContent(dialog), /已验证/)
  await clickButton(dialog, '确认')
  assert.deepEqual(requests, ['/users/info'])
  pending.resolve()
  await setImmediate()

  assert.equal(errors.at(-1), '暂时无法读取资料')
  assert.equal(username.disabled, true)
  await clickButton(dialog, '重试')
  assert.deepEqual(requests, ['/users/info', '/users/info'])
  assert.equal(username.disabled, false)
  assert.equal(username.value, 'Current')
  assert.equal(find(dialog, formField(dialog, '手机号')).value, current.telNum)
  assert.match(textContent(dialog), /未验证/)
})

test('保存个人资料时登录过期会清除持久会话，并返回登录页', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: false }
  const { root, router, storage, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    assert.equal(config.url, '/users/updateInfo')
    assert.equal(config.headers.Authorization, 'Bearer expired-token')
    throw new AxiosError('请求失败', undefined, config, undefined, {
      status: 401, data: { detail: '登录过期' }, headers: {}, config,
    })
  }, { token: 'expired-token', userInfo: account })
  await setImmediate()
  const dialog = await openProfileDialog(root)
  await fillInput(dialog, formField(dialog, '用户名'), 'Updated')
  await clickButton(dialog, '确认')

  assert.deepEqual(errors, ['登录已过期，请重新登录'])
  assert.equal(router.currentRoute.value.path, '/login')
  assert.equal(store.token, null)
  assert.equal(store.userInfo, null)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: null, userInfo: null })
})

test('其他请求使登录过期后，迟到的改名响应不会恢复已清除的资料', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: true }
  const pending = Promise.withResolvers()
  const { root, router, storage, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    if (config.url === '/users/updateInfo') return pending.promise
    assert.equal(config.url, '/images/catalog')
    throw new AxiosError('请求失败', undefined, config, undefined, {
      status: 401, data: { detail: '登录过期' }, headers: {}, config,
    })
  }, { token: 'expired-token', userInfo: account })
  await setImmediate()
  const dialog = await openProfileDialog(root)
  await fillInput(dialog, formField(dialog, '用户名'), 'Updated')
  await clickButton(dialog, '确认')

  await assert.rejects(request.get('/images/catalog'))
  pending.resolve({ ...account, username: 'Updated' })
  await setImmediate()

  assert.deepEqual(errors, ['登录已过期，请重新登录'])
  assert.equal(router.currentRoute.value.path, '/login')
  assert.equal(store.token, null)
  assert.equal(store.userInfo, null)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: null, userInfo: null })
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

test('等待用户管理导航时成功改名，随后返回的旧资料不会覆盖保存结果', async context => {
  const previousProfile = { ...managingAdmin, username: 'Before', phone_verified: true }
  const currentProfile = { ...previousProfile, username: 'After', telNum: '13800000023', phone_verified: false }
  const guardStarted = Promise.withResolvers()
  const guardResponse = Promise.withResolvers()
  let profileReads = 0
  const { root, router, storage } = await mountPage(context, RouterView, '/database', config => {
    if (config.url === '/users/manage') return [ownAccount, ordinaryAccount]
    if (config.url === '/users/updateInfo') {
      assert.deepEqual(JSON.parse(config.data), { username: 'After' })
      return currentProfile
    }
    assert.equal(config.url, '/users/info')
    profileReads++
    if (profileReads === 1) return previousProfile
    guardStarted.resolve()
    return guardResponse.promise
  }, { token: 'admin-token', userInfo: previousProfile })
  await setImmediate()
  assert.match(textContent(root), /用户管理/)

  const navigation = router.push('/userManagement')
  await guardStarted.promise
  const dialog = await openProfileDialog(root)
  await fillInput(dialog, formField(dialog, '用户名'), 'After')
  await clickButton(dialog, '确认')
  assertAvatar(profileAvatar(root), 'A', true)

  guardResponse.resolve(previousProfile)
  await navigation
  assert.equal(profileReads, 2)
  assert.equal(router.currentRoute.value.path, '/userManagement')
  assert.deepEqual(JSON.parse(storage.get('users')).userInfo, currentProfile)
  const reopened = await openProfileDialog(root)
  assert.equal(find(reopened, formField(reopened, '用户名')).value, 'After')
  assert.equal(find(reopened, formField(reopened, '手机号')).value, currentProfile.telNum)
  assert.match(textContent(reopened), /未验证/)
})

test('布局初次刷新与用户管理导航重叠时，迟到的布局响应不覆盖路由读到的资料', async context => {
  const previousProfile = { ...managingAdmin, username: 'Before', phone_verified: true }
  const currentProfile = { ...previousProfile, username: 'After', telNum: '13800000023', phone_verified: false }
  const layoutStarted = Promise.withResolvers()
  const layoutResponse = Promise.withResolvers()
  let profileReads = 0
  const { root, router, storage } = await mountPage(context, RouterView, '/database', config => {
    if (config.url === '/users/manage') return [ownAccount, ordinaryAccount]
    assert.equal(config.url, '/users/info')
    if (++profileReads === 1) {
      layoutStarted.resolve()
      return layoutResponse.promise
    }
    return currentProfile
  }, { token: 'admin-token', userInfo: previousProfile })

  await layoutStarted.promise
  await router.push('/userManagement')
  const dialog = await openProfileDialog(root)
  assert.equal(find(dialog, formField(dialog, '用户名')).disabled, true)
  layoutResponse.resolve(previousProfile)
  await setImmediate()

  assert.equal(router.currentRoute.value.path, '/userManagement')
  assert.deepEqual(JSON.parse(storage.get('users')).userInfo, currentProfile)
  const username = find(dialog, formField(dialog, '用户名'))
  assert.equal(username.disabled, false)
  assert.equal(username.value, 'After')
  assert.equal(find(dialog, formField(dialog, '手机号')).value, currentProfile.telNum)
  assert.match(textContent(dialog), /未验证/)
})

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
