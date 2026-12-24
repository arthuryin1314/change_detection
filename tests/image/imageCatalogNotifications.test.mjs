/* eslint vue/one-component-per-file: "off" -- Integration test with local UI stubs. */
import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import axios from 'axios'
import { createPinia } from 'pinia'
import { defineComponent, h, KeepAlive, shallowRef } from 'vue'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'

const server = await createTestServer({
  server: { hmr: false },
  plugins: [{
    name: 'image-catalog-notification-test',
    enforce: 'pre',
    resolveId(id) {
      if (id === '@/router' || id.replaceAll('\\', '/').endsWith('/src/router')) {
        return '\0catalog-test-router'
      }
    },
    load(id) {
      if (id === '\0catalog-test-router') return 'export default { replace: async () => {} }'
      if (id.endsWith('.vue')) return compileTestComponent(id, 'catalog-notifications')
    },
  }],
})
const originalAdapter = axios.defaults.adapter
let respond
axios.defaults.adapter = config => respond(config)
const api = await server.ssrLoadModule('/src/api/image/catalog.ts')
const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
const { default: Table } = await server.ssrLoadModule(
  '/src/components/image/ImageSelectionTable.vue',
)
const { default: Management } = await server.ssrLoadModule(
  '/src/views/image/components/ImageCatalog.vue',
)
const { default: ImageForm } = await server.ssrLoadModule('/src/views/image/components/ImageFormDialog.vue')

after(async () => {
  axios.defaults.adapter = originalAdapter
  await server.close()
})

function reply(config, data) {
  return { config, status: 200, data: { code: 200, data } }
}

function page(params, items) {
  return { ...params, items, total: 12, totalPages: 3 }
}

function descendants(node, tag) {
  return (node.children ?? []).flatMap(child => [
    ...(child.tag === tag ? [child] : []), ...descendants(child, tag),
  ])
}

const imageFormRecord = {
  id: 7, image_name: '原始影像', resolution: 5, capture_date: '2026-01-01',
  img_path: 'sample.tif', shp_path: 'sample.shp', prj_path: 'sample.prj', dbf_path: 'sample.dbf',
}

function mountImageForm() {
  const root = { children: [] }
  const visible = shallowRef(true)
  const app = renderer.createApp(defineComponent({ setup: () => () => h(ImageForm, { modelValue: visible.value, image: imageFormRecord }) }))
  app.use(createPinia())
  for (const name of ['ElDialog', 'ElForm', 'ElFormItem', 'ElDatePicker', 'ElInput', 'ElUpload', 'ElButton', 'ElProgress', 'ElPagination']) {
    app.component(name, defineComponent({ setup: (_, { attrs, slots, expose }) => {
      if (name === 'ElForm') expose({ resetFields() {}, scrollToField() {} })
      return () => h(name, attrs, name === 'ElDialog' && !attrs.modelValue ? [] : [slots.default?.(), slots.footer?.()])
    } }))
  }
  app.mount(root)
  return { app, root, visible }
}

test('关闭编辑影像时取消该弹窗自己的详情请求，旧响应不再提示', async () => {
  const loading = Promise.withResolvers()
  const pending = Promise.withResolvers()
  respond = config => { loading.resolve(config); return pending.promise }
  const { app, root, visible } = mountImageForm()
  try {
    const config = await loading.promise
    assert.equal(config.silentError, true)
    visible.value = false
    await settle()
    assert.equal(config.signal.aborted, true)
    pending.reject(new axios.AxiosError('Network Error', 'ERR_NETWORK', config))
    await settle()
    assert.equal(descendants(root, 'p').length, 0)
  } finally { app.unmount() }
})

test('影像保存回执不明或正忙时先查影像库，影像文件错误定位到原字段', async () => {
  const failures = [
    { data: { accepted: true }, status: 200 },
    'network',
    { data: { code: 409, message: '影像正在处理中', data: { error_code: 'RESOURCE_BUSY', auto_retry: false } }, status: 200 },
    { data: { code: 409, message: '影像正在处理中', data: { error_code: 'RESOURCE_BUSY', auto_retry: true } }, status: 200 },
    { data: { code: 409, message: '这次上传已用于其他操作。请先核对影像列表。', data: { actions: ['check_upload'] } }, status: 200 },
    { data: { code: 422, message: '请选择有效的影像文件', data: { error_code: 'INVALID_FIELD', field: 'imageFile' } }, status: 200 },
  ]
  let saves = 0
  const requests = []
  respond = async config => {
    requests.push(config.method)
    if (config.method === 'get') return reply(config, imageFormRecord)
    const failure = failures[saves++]
    if (failure === 'network') throw new axios.AxiosError('Network Error', axios.AxiosError.ERR_NETWORK, config)
    return { config, ...failure }
  }
  const { app, root } = mountImageForm()
  try {
    await settle()
    const button = label => descendants(root, 'ElButton').find(node => node.children.some(child => child.text?.trim() === label))
    for (const message of [
      /暂时无法确认影像是否已保存。资料和选中的文件都还在，请先点“查看影像列表”核对，避免重复提交。/,
      /网络已断开，暂时无法确认影像是否已保存。资料和选中的文件都还在。网络恢复后，请先点“查看影像列表”核对，避免重复上传。/,
      /上次保存仍在处理，系统不会自动重试。资料和文件都还在，请稍后点“查看影像列表”核对，先不要重复提交。/,
      /上次保存仍在处理，系统会自动继续。资料和文件都还在，稍后可点“查看影像列表”核对，无需重复提交。/,
      /这次上传已用于其他操作.*资料和文件都还在，可点“查看影像列表”核对。/,
    ]) {
      await button('确认').onClick()
      await settle()
      assert.match(descendants(root, 'p').find(node => node.role === 'alert').text, message)
      assert.equal(button('确认'), undefined)
      assert.equal(button('确认未保存，返回表单'), undefined)
      await button('查看影像列表').onClick()
      await settle()
      assert.equal(requests.at(-1), 'get')
      assert.equal(descendants(root, 'ElInput')[0].modelValue, imageFormRecord.image_name)
      assert.equal(descendants(root, 'p').some(node => node.role === 'alert'), false)
      await button('确认未保存，返回表单').onClick()
      await settle()
    }
    await button('确认').onClick()
    await settle()
    assert.equal(descendants(root, 'ElFormItem').find(field => field.prop === 'imageFile').error, '请选择有效的影像文件')
    assert.equal(descendants(root, 'ElInput')[0].modelValue, imageFormRecord.image_name)
    assert.equal(saves, 6)
  } finally { app.unmount() }
})

function mount({ management = false } = {}) {
  const showCached = shallowRef(true)
  const selected = shallowRef(42)
  const cachePage = defineComponent({
    setup: () => () => h(Table, { selectedImageId: selected.value }),
  })
  const otherPage = defineComponent({ setup: () => () => h('div') })
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  const firstUser = { id: 1, username: 'first' }
  users.startSession({ token: 'first', userInfo: firstUser }, users.sessionVersion)
  const root = { children: [] }
  const content = defineComponent({
    setup: () => () => [h(Table, { selectedImageId: null }), h(KeepAlive, null, {
      default: () => h(showCached.value ? cachePage : otherPage),
    }), management ? h(Management) : null],
  })
  const app = renderer.createApp(defineComponent({
    setup: () => () => users.token ? h(content, { key: users.sessionVersion }) : null,
  }))
  app.use(pinia)
  const ui = ['ElTable', 'ElTableColumn', 'ElPagination', 'ElInput', 'ElButton', 'ElTag', 'ElCard']
  for (const name of ui) {
    app.component(name, defineComponent({ setup: (_, { attrs, slots }) => () => h(name, attrs,
      name === 'ElCard' || name === 'ElTable' ? slots.default?.() : [],
    ) }))
  }
  app.directive('loading', {})
  app.mount(root)
  return { app, root, showCached, users }
}

test('成功增删改使活跃列表取新数据，缓存列表激活后保留独立分页和选择', async () => {
  const queries = []
  const existing = { id: 42, image_name: '原名称' }
  let records = [existing]
  respond = async config => {
    if (config.method !== 'get') return reply(config, { id: config.method === 'put' ? 42 : 51 })
    queries.push(config.params.page)
    return reply(config, page(config.params, records))
  }
  const { app, root, showCached } = mount()
  try {
    await settle()
    descendants(root, 'ElPagination')[1].onCurrentChange(2)
    await settle()
    showCached.value = false
    await settle()
    queries.length = 0

    const added = { id: 51, image_name: '上传影像' }
    records = [existing, added]
    await api.createImage(new FormData())
    await settle()
    assert.deepEqual(descendants(root, 'ElTable')[0].data, [existing, added])

    const edited = { ...existing, image_name: '修改后名称' }
    records = [edited, added]
    await api.updateImage(42, new FormData())
    await settle()
    assert.deepEqual(descendants(root, 'ElTable')[0].data, [edited, added])

    records = [edited]
    await api.deleteImage(51)
    await settle()
    assert.deepEqual(descendants(root, 'ElTable')[0].data, [edited])
    assert.deepEqual(queries, [1, 1, 1])

    showCached.value = true
    await settle()
    assert.deepEqual(queries, [1, 1, 1, 2])
    const cached = descendants(root, 'ElTable')[1]
    assert.deepEqual(cached.data, [edited])
    assert.equal(cached['row-class-name']({ row: edited }), 'image-row-selected')

    showCached.value = false
    await settle()
    showCached.value = true
    await settle()
    assert.deepEqual(queries, [1, 1, 1, 2])
  } finally {
    app.unmount()
  }
})

test('数据管理影像变更后按当前关键词和页码重查', async () => {
  const queries = []
  respond = async config => {
    if (config.method === 'put') return reply(config, { id: 7 })
    if (config.params.pageSize === 10) queries.push(config.params)
    return reply(config, page(config.params, []))
  }
  const { app, root } = mount({ management: true })
  try {
    await settle()
    descendants(root, 'ElInput')[0].onInput('湿地')
    await new Promise(resolve => setTimeout(resolve, 420))
    descendants(root, 'ElPagination').at(-1).onCurrentChange(2)
    await settle()
    assert.deepEqual(queries.at(-1), { page: 2, pageSize: 10, keyword: '湿地' })
    const beforeEdit = queries.length
    await api.updateImage(7, new FormData())
    await settle()
    assert.deepEqual(queries.slice(beforeEdit), [{ page: 2, pageSize: 10, keyword: '湿地' }])
  } finally {
    app.unmount()
  }
})

test('影像搜索保留超长原文，修正到 100 个字符可查询，清空恢复全部', async context => {
  context.mock.timers.enable({ apis: ['setTimeout'] })
  const queries = []
  respond = async config => {
    if (config.params.pageSize === 10) queries.push(config.params)
    return reply(config, page(config.params, []))
  }
  const { app, root } = mount({ management: true })
  try {
    await settle()
    const input = descendants(root, 'ElInput')[0]
    const type = value => {
      input['onUpdate:modelValue'](value)
      input.onInput(value)
    }
    assert.match(descendants(root, 'p').map(node => node.text).join(' '), /搜索影像名称，最多 100 个字符/)
    const oversize = '🌏'.repeat(101)
    type(oversize)
    context.mock.timers.tick(400)
    await settle()
    assert.equal(input.modelValue, oversize)
    assert.match(descendants(root, 'p').find(node => node.role === 'alert').text, /请将搜索词缩短到 100 个字符以内/)
    assert.equal(queries.length, 1)
    const limit = '🌏'.repeat(100)
    type(` ${limit} `)
    context.mock.timers.tick(400)
    await settle()
    assert.deepEqual(queries.at(-1), { page: 1, pageSize: 10, keyword: limit })
    assert.equal(descendants(root, 'p').some(node => node.role === 'alert'), false)
    type('')
    context.mock.timers.tick(400)
    await settle()
    assert.deepEqual(queries.at(-1), { page: 1, pageSize: 10 })
  } finally { app.unmount() }
})

test('切换账号后旧读取和旧写入回包不能覆盖新列表或触发重查', async () => {
  const oldRead = Promise.withResolvers()
  const oldWrite = Promise.withResolvers()
  let nextReads = 0
  const newRecord = { id: 58, image_name: '账号二的影像' }
  respond = async config => {
    if (config.headers.Authorization === 'Bearer first') {
      return config.method === 'get'
        ? reply(config, page(config.params, await oldRead.promise))
        : reply(config, await oldWrite.promise)
    }
    assert.equal(config.headers.Authorization, 'Bearer next')
    nextReads++
    return reply(config, page(config.params, [newRecord]))
  }
  const { app, root, users } = mount()
  try {
    const staleWrite = assert.rejects(api.updateImage(7, new FormData()), axios.isCancel)
    const nextUser = { id: 2, username: 'next' }
    users.startSession({ token: 'next', userInfo: nextUser }, users.sessionVersion)
    await settle()
    assert.equal(nextReads, 2)
    oldRead.resolve([{ id: 7, image_name: '账号一的旧影像' }])
    oldWrite.resolve({ id: 7 })
    await staleWrite
    await settle()
    assert.equal(nextReads, 2)
    const rows = descendants(root, 'ElTable').map(table => table.data)
    assert.deepEqual(rows, [[newRecord], [newRecord]])
  } finally {
    app.unmount()
  }
})
