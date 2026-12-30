/* eslint vue/one-component-per-file: "off" -- UI adapter stubs; feature components remain real. */
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { setImmediate } from 'node:timers/promises'
import { transformWithEsbuild } from 'vite'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createPinia } from 'pinia'
import { defineComponent, h, inject, KeepAlive, nextTick, provide, shallowRef } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { createTestServer } from './vite.mjs'
import { renderer } from './vueRenderer.mjs'

const runtime = { queries: [], updates: [], uploads: [], messages: [], admin: false, list: null, save: null, upload: null }
globalThis.__modelCatalogTest = runtime
const server = await createTestServer({
  ssr: { noExternal: ['element-plus'] },
  server: { hmr: false },
  plugins: [{
    name: 'model-catalog-test', enforce: 'pre',
    resolveId(id) { if (id === 'element-plus') return '\0catalog-ui' },
    async load(id) {
      if (id === '\0catalog-ui') return `export const ElMessage = {
        success(message) { globalThis.__modelCatalogTest.messages.push(message) },
        warning(message) { globalThis.__modelCatalogTest.messages.push(message) }
      }; export const ElMessageBox = { confirm(...args) { return globalThis.__modelCatalogTest.confirm(...args) } }`
      if (id.endsWith('/utils/http/request.ts')) return `
        export default {
          get: (url, config) => url === '/models/list' ? globalThis.__modelCatalogTest.list(config.params)
            : url === '/notifications/unread' ? { unread_count: 0, latest_id: globalThis.__modelCatalogTest.notice?.id ?? 0, allowed_types: ['model_validation'] }
            : url.startsWith('/models/uploads/') ? globalThis.__modelCatalogTest.receipt(url)
            : globalThis.__modelCatalogTest.versions(url),
          put: (url, data) => globalThis.__modelCatalogTest.save(Number(url.split('/').at(-1)), data),
          delete: url => globalThis.__modelCatalogTest.remove(Number(url.split('/').at(-1))),
          post: (url, data, config) => url === '/notifications/reminders' ? globalThis.__modelCatalogTest.remind(data.mode)
            : url.startsWith('/models/uploads/') ? globalThis.__modelCatalogTest.resolveReceipt(url)
            : url.endsWith('/retry') ? globalThis.__modelCatalogTest.retry(url)
            : ['production', 'offline', 'restore'].includes(url.split('/').at(-1)) ? globalThis.__modelCatalogTest.manage(url)
            : globalThis.__modelCatalogTest.upload(url, data, config),
        }
      `
      if (id.endsWith('.vue')) {
        const { descriptor } = parse(await readFile(id, 'utf8'))
        return (await transformWithEsbuild(
          compileScript(descriptor, {
            id: 'catalog-test',
            inlineTemplate: true,
            // The in-memory renderer uses individual nodes for static content as well.
            templateOptions: { compilerOptions: { hoistStatic: false } },
          }).content,
          id + '.ts', { loader: 'ts' },
        )).code
      }
    },
  }],
})
const { default: Page } = await server.ssrLoadModule('/src/views/model/index.vue')
const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
const { useNotificationStore } = await server.ssrLoadModule('/src/stores/notification.ts')
const catalogRows = [
  { id: 15, model_name: '土地 A', model_type: 'land-cover', description: '土地分类', tags: ['RGB'],
    production_version_id: 20, updated_at: '2026-10-24T10:00:00Z', business_capabilities: [], availability: 'UNAVAILABLE',
    version: { id: 20, version: 'v1', status: 'AVAILABLE', framework: 'PyTorch', input_description: '单幅 RGB GeoTIFF',
      input_bands: [1, 2, 3], resource_requirements: { cpu_cores: 2, memory_mb: 4096, gpu_count: 1 }, availability: 'UNAVAILABLE' } },
  { id: 16, model_name: '变化 B', model_type: 'change-detection', description: null, tags: [],
    production_version_id: 22, updated_at: '2026-10-24T10:00:00Z', business_capabilities: ['binary-change'], availability: 'AVAILABLE',
    version: { id: 22, version: 'v2', status: 'AVAILABLE', framework: 'PyTorch', input_description: '双时相 RGB GeoTIFF',
      input_bands: [1, 2, 3], resource_requirements: { cpu_cores: 2, memory_mb: 4096, gpu_count: 1 }, availability: 'AVAILABLE' } },
]
function managedVersion(version, usage, allowedActions, validation = 'PASSED') {
  return { ...version, usage_status: usage, allowed_actions: allowedActions, validation_status: validation }
}
function nodes(node) { return [node, ...(node.children || []).flatMap(nodes)] }
function textOf(node) { return (node.text || '') + (node.children || []).map(textOf).join('') }
async function flush() { await setImmediate(); await nextTick() }
function button(root, label) {
  return nodes(root).find(node => ['el-button', 'button'].includes(node.tag) && textOf(node).trim() === label)
}

async function mount(admin = false, initialList) {
  runtime.queries = []; runtime.updates = []; runtime.uploads = []; runtime.messages = []; runtime.admin = admin
  runtime.notice = null
  runtime.remind = mode => ({
    cursor: runtime.notice?.id ?? 0,
    items: mode === 'online' && runtime.notice ? [runtime.notice] : [],
    counts: { success: 0, failed: 0, partial: 0, cancelled: 0, stopped: 0 },
    has_more: false,
  })
  runtime.list = initialList ?? (async params => {
    runtime.queries.push(params)
    const items = catalogRows.filter(row => (!params.modelType || row.model_type === params.modelType)
      && (!params.keyword || row.model_name.includes(params.keyword)))
    return { items: structuredClone(items), total: items.length, page: params.page, pageSize: params.pageSize, can_manage: runtime.admin }
  })
  runtime.save = async (id, payload) => { runtime.updates.push({ id, payload }) }
  runtime.deletes = []; runtime.confirmations = []
  runtime.confirm = async (...args) => { runtime.confirmations.push(args) }
  runtime.remove = async id => { runtime.deletes.push(id); return { cleanup_pending: false } }
  runtime.versions = async url => url.endsWith('/diagnostics') ? {
    version_id: 20, version: 'v1', status: 'VALIDATION_FAILED', image_digest: null,
    identity: { package_sha256: 'private-hash' },
    attempts: [{ id: 1, stage: 'FAILED', image_digest: 'private-image', logs: 'private stack',
      failure: { code: 'TIMEOUT', message: '验证超时' }, result: null, started_at: '2026-10-25', finished_at: '2026-10-25' }],
  } : { production_version_id: null, items: runtime.admin
    ? [managedVersion({ ...catalogRows[0].version, status: 'VALIDATION_FAILED' }, 'INACTIVE', [], 'FAILED')]
    : [] }
  runtime.retry = async () => ({ status: 'UPLOADING' })
  runtime.receipt = async () => { throw new Error('意外的受理回执查询') }
  runtime.resolveReceipt = async () => { throw new Error('意外的受理回执确认') }
  runtime.manage = async url => { throw new Error(`意外的模型版本请求 ${url}`) }
  runtime.upload = async (url, payload, config) => {
    runtime.uploads.push({ url, payload, config })
    return { submission_id: payload.get('submission_id'), model_id: Number(payload.get('model_id') ?? 17), version_id: 21, version: 'v2', status: 'UPLOADING' }
  }
  const root = { children: [] }
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  const notifications = useNotificationStore(pinia)
  const showCatalog = shallowRef(true)
  const OtherPage = defineComponent({ setup: () => () => h('div', '其他页面') })
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/modelDatabase', name: 'modelDatabase', component: Page }],
  })
  await router.push({ name: 'modelDatabase' })
  const CatalogRoutes = defineComponent({ setup: () => () => h(KeepAlive, null, {
    default: () => showCatalog.value ? h(Page) : h(OtherPage),
  }) })
  const app = renderer.createApp(defineComponent({ setup: () => () => h(CatalogRoutes, { key: users.sessionVersion }) }))
  app.use(pinia)
  app.use(router)
  for (const name of ['el-card', 'el-button', 'el-input', 'el-select', 'el-option', 'el-tag', 'el-pagination', 'el-form', 'el-form-item', 'el-alert', 'el-empty', 'el-progress', 'el-steps', 'el-step']) {
    app.component(name, defineComponent({ setup(_, { attrs, slots }) {
      return () => h(name, attrs, [slots.header ? slots.header() : [], slots.default ? slots.default() : [], slots.footer ? slots.footer() : [],
        slots.title ? slots.title() : [], slots.description ? slots.description() : [],
        name === 'el-form-item' && attrs.error ? h('p', { role: 'alert' }, String(attrs.error)) : null])
    } }))
  }
  app.component('ElDialog', defineComponent({ props: { modelValue: Boolean }, emits: ['update:modelValue'], setup(props, { attrs, emit, slots }) {
    return () => props.modelValue ? h('el-dialog', {
      ...attrs,
      'onUpdate:modelValue': value => emit('update:modelValue', value),
    }, [slots.default(), slots.footer ? slots.footer() : []]) : null
  } }))
  app.component('ElTable', defineComponent({ props: { data: { type: Array, required: true } }, setup(props, { slots }) {
    provide('catalogRows', () => props.data)
    return () => h('el-table', slots.default())
  } }))
  app.component('ElTableColumn', defineComponent({ props: { prop: { type: String, default: undefined }, label: { type: String, required: true } }, setup(props, { slots }) {
    const rows = inject('catalogRows')
    return () => h('el-table-column', { label: props.label }, rows().map(row => h('cell', slots.default ? slots.default({ row }) : String(row[props.prop]))))
  } }))
  app.directive('loading', {
    mounted(node, binding) { node.loading = binding.value },
    updated(node, binding) { node.loading = binding.value },
  })
  app.mount(root)
  await flush()
  return { app, root, users, showCatalog, router, notifications }
}
test.after(async () => { await server.close(); delete globalThis.__modelCatalogTest })

export { mount, runtime, catalogRows, managedVersion, nodes, textOf, flush, button }
