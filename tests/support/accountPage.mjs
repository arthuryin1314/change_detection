import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AxiosError } from 'axios'
import { createPinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import { createRenderer, defineComponent, h, nextTick, watch } from 'vue'
import { RouterView } from 'vue-router'
import { compileTestComponent, createTestServer, sourceRoot } from './vite.mjs'
import { createTestRouter } from './router.mjs'
import { installTestStorage } from './webStorage.mjs'

test.before(() => {
  globalThis.MouseEvent = class MouseEvent extends Event {}
  globalThis.document = { activeElement: null }
})
test.after(() => {
  delete globalThis.MouseEvent
  delete globalThis.document
})

const boundaryModules = {
  '\0account-role-notifications': 'export default { render: () => null }',
  '\0account-role-messages': `
    export const errors = []
    export const warnings = []
    export const infos = []
    export const successes = []
    export const ElMessage = Object.assign(() => {}, {
      success(message) { successes.push(message) },
      error(message) { errors.push(message) },
      warning(message) { warnings.push(message) },
      info(message) { infos.push(message) },
    })
    export const ElMessageBox = {}
  `,
  '\0account-role-request-router': `
    let router
    export function bindRouter(value) { router = value }
    export default { replace(path) { return router.replace(path) } }
  `,
  '\0account-role-openlayers': `
    import Observable from 'ol/Observable.js'
    import View from 'ol/View.js'
    export const DEFAULT_CENTER = [0, 0]
    export const DEFAULT_ZOOM = 4
    export function createOpenLayersMap(_target, options) {
      const map = new Observable()
      const view = new View(options)
      map.getView = () => view
      map.setTarget = () => {}
      map.updateSize = () => {}
      return map
    }
  `,
}

const server = await createTestServer({
  plugins: [{
    name: 'account-role-test',
    resolveId(id) {
      if (id in boundaryModules) return id
    },
    load(id) {
      if (id in boundaryModules) return boundaryModules[id]
      if (id.endsWith('.vue')) return compileTestComponent(id, 'account-role-test')
    },
  }],
  resolve: {
    alias: [
      { find: /^element-plus$/, replacement: '\0account-role-messages' },
      { find: /^async-validator$/, replacement: 'async-validator/dist-web/index.js' },
      { find: /^@\/router$/, replacement: '\0account-role-request-router' },
      { find: /^@\/utils\/map\/openlayers$/, replacement: '\0account-role-openlayers' },
      { find: /^@\/views\/notification\/NotificationCenter\.vue$/, replacement: '\0account-role-notifications' },
      { find: '@', replacement: sourceRoot },
    ],
  },
  // Run the form through Vite so it gets the same async-validator export as the app.
  ssr: { noExternal: ['element-plus', 'async-validator'] },
})
test.after(() => server.close())

const { ElButton } = await server.ssrLoadModule('element-plus/es/components/button/index.mjs')
const { ElForm, ElFormItem } = await server.ssrLoadModule('element-plus/es/components/form/index.mjs')
const { ElInput } = await server.ssrLoadModule('element-plus/es/components/input/index.mjs')
const { ElRadio, ElRadioGroup } = await server.ssrLoadModule('element-plus/es/components/radio/index.mjs')
const { ID_INJECTION_KEY } = await server.ssrLoadModule('element-plus/es/hooks/use-id/index.mjs')

const { errors, warnings, infos, successes, ElMessageBox } =
  await server.ssrLoadModule('\0account-role-messages')
const { bindRouter } = await server.ssrLoadModule('\0account-role-request-router')
const { default: request } = await server.ssrLoadModule('/src/utils/http/request.ts')
const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
const { useMapViewStore } = await server.ssrLoadModule('/src/stores/mapView.ts')
const { default: BaseOlMap } = await server.ssrLoadModule('/src/components/map/BaseOlMap.vue')
const { default: SignUp } = await server.ssrLoadModule('/src/views/auth/signUp/index.vue')
const { default: Login } = await server.ssrLoadModule('/src/views/auth/login/index.vue')
const { default: Layout } = await server.ssrLoadModule('/src/views/layout/index.vue')
const { default: layoutRoute } = await server.ssrLoadModule('/src/router/modules/layout.ts')
const { default: authRoutes } = await server.ssrLoadModule('/src/router/modules/auth.ts')
const { registerNavigationGuards } = await server.ssrLoadModule('/src/router/guards.ts')
const { registerImageCatalogNavigation } = await server.ssrLoadModule('/src/router/imageCatalogNavigation.ts')
const { default: ForgotPassword } = await server.ssrLoadModule('/src/views/auth/forgotPassword/index.vue')
const { default: App } = await server.ssrLoadModule('/src/App.vue')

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

async function fillRegistrationCode(root, value) {
  await fillInput(root, node => node['aria-label'] === '短信验证码', value)
}

function formField(dialog, label) {
  const fieldLabel = find(dialog, node => node.tag === 'label' && textContent(node).trim() === label)
  return node => node.id === fieldLabel.for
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

async function mountPage(context, page, path, adapter, storedSession, additionalLayoutRoutes = [], { renderCatalog = false } = {}) {
  errors.length = 0
  warnings.length = 0
  infos.length = 0
  successes.length = 0
  const root = { children: [] }
  const { entries: storage, storage: browserStorage } = installTestStorage(context)
  if (storedSession) browserStorage.setItem('users', JSON.stringify(storedSession))
  const pinia = createPinia().use(createPersistedState({ storage: browserStorage }))
  const emptyPage = { render: () => null }
  const router = createTestRouter(page === RouterView
    ? [
      {
        ...layoutRoute,
        children: [
          ...layoutRoute.children.map(route => route.path === '/database' && !renderCatalog
            ? { ...route, component: emptyPage }
            : route),
          ...additionalLayoutRoutes,
        ],
      },
      ...authRoutes,
    ]
    : [
      { path: '/', component: emptyPage, children: page === Layout ? layoutRoute.children : [] },
      ...authRoutes,
    ],
  )
  if (page === RouterView) registerNavigationGuards(router)
  if (renderCatalog) registerImageCatalogNavigation(router)
  const app = renderer.createApp(page === Layout ? Layout : App)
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
  if (renderCatalog) {
    app.component('ElTable', (_, { attrs }) => h('el-table', attrs,
      attrs.data.length ? attrs.data.map(row => h('span', row.image_name)) : attrs['empty-text']))
    app.component('ElAutocomplete', (_, { attrs }) => h('el-autocomplete', attrs))
    for (const tag of ['ElTableColumn', 'ElAlert', 'ElTag', 'ElPagination', 'ElSelect', 'ElOption', 'ElDatePicker', 'ElUpload', 'ElProgress', 'ElCheckbox']) {
      app.component(tag, (_, { attrs, slots }) => h(tag, attrs, slots.default?.()))
    }
    app.directive('loading', {})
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
    status: 200,
    data: { code: 200, message: 'success', data: await adapter(config) },
    headers: {},
    config,
  })
  await router.push(path)
  context.after(() => app.unmount())
  app.mount(root)
  return { root, router, storage, pinia, store: useUsersStore(pinia) }
}

const password = 'test!pass9+#'

const legacyPassword = ' legacy! '

function registrationError(config, status, message, data) {
  const response = { status, data: { code: status, message, data }, config }
  return new AxiosError(message, undefined, config, undefined, response)
}

const newPasswordHint = '6～20 位，须包含英文字母和数字，可以使用特殊字符。'

export {
  descendants,
  textContent,
  find,
  fillInput,
  fillRegistrationCode,
  formField,
  clickButton,
  mountPage,
  password,
  legacyPassword,
  registrationError,
  newPasswordHint,
  SignUp,
  Login,
  Layout,
  ForgotPassword,
  errors,
  warnings,
  infos,
  successes,
  ElMessageBox,
  request,
  bindRouter,
  useUsersStore,
  useMapViewStore,
  BaseOlMap,
}

export function profileAvatar(root) {
  return find(root, node => node.tag === 'button' && node['aria-label'] === '查看个人资料')
}

export async function openProfileDialog(root) {
  await profileAvatar(root).onClick()
  await nextTick()
  return find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
}

export function assertAvatar(avatar, initial, isAdmin) {
  assert.equal(textContent(avatar).trim(), initial)
  assert.equal(avatar.class.includes('is-admin'), isAdmin)
  assert.equal([...descendants(avatar)].some(node => node.tag === 'svg'), isAdmin)
}

export function accountClosureDialog(root) {
  return find(root, node => node.tag === 'el-dialog' && node.title === '注销账号')
}

export function readyAccountClosurePreview(confirmation_token = 'account-preview') {
  return {
    blockers: [], confirmation_token,
    counts: { images: 2, tasks: 3, identifications: 1, comparisons: 0, binary_results: 0, vector_exports: 0, pdf_reports: 0, change_zips: 0 },
  }
}
