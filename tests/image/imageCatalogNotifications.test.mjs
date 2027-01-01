/* eslint vue/one-component-per-file: "off" -- Integration test with local UI stubs. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, beforeEach, test } from 'node:test'
import { setImmediate as settle } from 'node:timers/promises'
import axios from 'axios'
import { writeArrayBuffer } from 'geotiff'
import { createPinia } from 'pinia'
import { ElMessage } from 'element-plus'
import { defineComponent, h, inject, KeepAlive, provide, shallowRef } from 'vue'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'
import { installTestStorage } from '../support/webStorage.mjs'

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

beforeEach(context => { installTestStorage(context) })

function reply(config, data) {
  return { config, status: 200, data: { code: 200, data } }
}

function uploadStarted(config, status = 'awaiting_confirmation', uploadedChunks = [0]) {
  return uploadReceipt({ upload: JSON.parse(config.data) }, status, uploadedChunks)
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
  id: 7, image_name: '原始影像', content_version: 'a'.repeat(32), resolution: 5, capture_date: '2026-01-01',
  image_version: 'b'.repeat(32),
  img_path: 'sample.tif', bbox: [120.82, 31.97, 120.83, 31.98],
}

function imageMutationPreview(config, references = [], version = imageFormRecord.image_version) {
  return reply(config, { image_id: 7, image_version: version, references })
}

function mountImageForm(image = imageFormRecord, auth = { token: 'owner', userInfo: { id: 1 } }, uploadDraft = null) {
  const root = { children: [] }
  const visible = shallowRef(true)
  const pinia = createPinia()
  const users = useUsersStore(pinia)
  if (auth) users.startSession(auth, users.sessionVersion)
  const app = renderer.createApp(defineComponent({ setup: () => () => h(ImageForm, {
    key: users.sessionVersion,
    image, uploadDraft, modelValue: visible.value, 'onUpdate:modelValue': value => { visible.value = value },
  }) }))
  app.use(pinia)
  app.component('ElAutocomplete', defineComponent({ setup: (_, { attrs, slots }) => {
    const items = shallowRef([])
    const search = value => new Promise(resolve => {
      attrs['fetch-suggestions'](value, values => { items.value = values; resolve() })
    })
    return () => h('ElAutocomplete', {
      modelValue: attrs['model-value'],
      onFocus: () => search(attrs['model-value']),
      'onUpdate:modelValue': attrs['onUpdate:modelValue'],
      onInput: value => {
        attrs['onUpdate:modelValue'](value)
        return search(value)
      },
    }, items.value.map(item => h('li', {
      role: 'option',
      onClick() {
        attrs['onUpdate:modelValue'](item.value)
        attrs.onSelect(item)
        items.value = []
      },
    }, slots.default?.({ item }))))
  } }))
  for (const name of ['ElDialog', 'ElForm', 'ElFormItem', 'ElDatePicker', 'ElInput', 'ElCheckbox', 'ElUpload', 'ElButton', 'ElProgress', 'ElPagination', 'RouterLink']) {
    app.component(name, defineComponent({ setup: (_, { attrs, slots, expose }) => {
      if (name === 'ElForm') expose({ resetFields() {}, scrollToField() {} })
      if (name === 'ElUpload') {
        return () => h(name, attrs, [
          slots.default?.(),
          ...attrs['file-list'].map(file => h('span', { key: file.uid }, file.name)),
        ])
      }
      return () => h(name, {
        ...attrs,
        ...(name === 'ElInput' || name === 'ElDatePicker'
          ? { modelValue: attrs['model-value'] ?? attrs.modelValue }
          : {}),
      }, name === 'ElDialog' && !attrs.modelValue ? [] : [slots.default?.(), slots.footer?.()])
    } }))
  }
  app.mount(root)
  return { app, root, visible, users }
}

function imageFormField(root, prop) {
  return descendants(root, 'ElFormItem').find(item => item.prop === prop)
}

function imageOptionalInput(root, prop) {
  return descendants(imageFormField(root, prop), 'ElAutocomplete')[0]
}

function nodeText(node) {
  return node.text ?? (node.children ?? []).map(nodeText).join('')
}

function recoveryDraft() {
  return {
    upload: {
      uploadId: 'a'.repeat(32), purpose: 'create', fileName: 'original.tif', fileSize: 3,
      chunkSize: 10 * 1024 * 1024, totalChunks: 1, fileHash: 'b'.repeat(32), hashAlgorithm: 'md5',
    },
    metadata: { imageName: '已提交的资料', resolutionX: '5', resolutionY: '7', captureDate: '2026-01-01', satellite: '', imageType: '', regionCode: '' },
  }
}

function uploadReceipt(draft, status, uploadedChunks = []) {
  const { uploadId, purpose, targetImageId = null, totalChunks, fileSize, chunkSize } = draft.upload
  const active = ['uploading', 'paused', 'awaiting_confirmation', 'processing'].includes(status)
  const uploadedBytes = ['saved', 'processing'].includes(status) ? fileSize
    : uploadedChunks.reduce((total, index) => total + Math.min(chunkSize, fileSize - index * chunkSize), 0)
  return {
    uploadId, purpose, targetImageId, totalChunks, uploadedChunks, status, uploadedBytes, fileSize,
    expiresAt: active ? '2027-01-31T08:00:00.000Z' : null, resultImageId: null, resultContentVersion: null,
  }
}

function findButton(root, label) {
  return descendants(root, 'ElButton').find(node => nodeText(node).trim() === label)
}

test('找回上传按服务器确认字节数显示进度和原到期时间', async () => {
  const draft = recoveryDraft()
  Object.assign(draft.upload, { fileSize: 10, chunkSize: 6, totalChunks: 2 })
  const expiresAt = '2027-01-31T08:00:00.000Z'
  respond = async config => reply(config, {
    ...uploadReceipt(draft, 'uploading'), uploadedChunks: [0], uploadedBytes: 6,
    fileSize: 10, expiresAt,
  })
  const { app, root } = mountImageForm(null, undefined, draft)
  try {
    await settle()
    assert.equal(descendants(root, 'ElProgress')[0]?.percentage, 60)
    assert.match(nodeText(root), /已传 6 B \/ 10 B/u)
    assert.equal(descendants(root, 'time')[0]?.datetime, expiresAt)
  } finally {
    app.unmount()
  }
})

test('主动暂停保留有效期，选回原文件后手动继续同一个编号', async () => {
  const draft = recoveryDraft()
  Object.assign(draft.upload, { chunkSize: 2, totalChunks: 2, fileHash: '900150983cd24fb0d6963f7d28e17f72' })
  const url = `/images/uploads/${draft.upload.uploadId}`
  const requests = []
  let status = 'uploading'
  respond = async config => {
    requests.push([config.method, config.url])
    if (config.url === `${url}/pause`) status = 'paused'
    if (config.url === `${url}/resume`) status = 'uploading'
    if (config.url === `${url}/chunks/1`) {
      assert.equal(await config.data.get('chunk').text(), 'c')
      return reply(config, uploadReceipt(draft, 'awaiting_confirmation', [0, 1]))
    }
    if (config.url === '/images') return reply(config, imageFormRecord)
    return reply(config, uploadReceipt(draft, status, [0]))
  }
  const { app, root } = mountImageForm(null, undefined, draft)
  try {
    await settle()
    const expiresAt = descendants(root, 'time')[0].datetime
    const pause = findButton(root, '暂停上传')
    assert.ok(pause)
    await pause.onClick()
    await settle()
    assert.match(nodeText(root), /已暂停/u)
    assert.equal(descendants(root, 'time')[0].datetime, expiresAt)
    assert.deepEqual(requests, [['get', url], ['post', `${url}/pause`]])
    assert.equal(findButton(root, '继续上传').disabled, true)

    descendants(root, 'ElUpload')[0]['onUpdate:fileList']([{
      name: draft.upload.fileName, raw: new File(['abc'], draft.upload.fileName),
    }])
    await settle()
    await findButton(root, '继续上传').onClick()
    await settle()
    assert.deepEqual(requests.slice(2), [
      ['get', url], ['post', '/images/uploads'], ['post', `${url}/resume`], ['put', `${url}/chunks/1`], ['post', '/images'],
    ])
    assert.match(nodeText(root), /影像已保存/u)
  } finally {
    app.unmount()
  }
})

for (const action of ['暂停', '取消']) {
  test(`选回原图后在摘要未完成时${action}，立即退出提交等待`, async context => {
    const draft = recoveryDraft()
    draft.upload.hashAlgorithm = 'sha256-parts-v1'
    draft.upload.fileHash = createHash('sha256').update(createHash('sha256').update('abc').digest()).digest('hex')
    const digest = Promise.withResolvers()
    const pendingDigest = context.mock.method(crypto.subtle, 'digest', async (_, input) => {
      await digest.promise
      return Uint8Array.from(createHash('sha256').update(new Uint8Array(input)).digest()).buffer
    })
    const url = `/images/uploads/${draft.upload.uploadId}`
    const requests = []
    let status = 'uploading'
    respond = async config => {
      requests.push([config.method, config.url])
      if (config.url === `${url}/pause`) status = 'paused'
      if (config.method === 'delete') status = 'cancelled'
      if (config.url === `${url}/resume`) status = 'uploading'
      if (config.url === `${url}/chunks/0`) {
        assert.equal(await config.data.get('chunk').text(), 'abc')
        return reply(config, uploadReceipt(draft, 'awaiting_confirmation', [0]))
      }
      if (config.url === '/images') return reply(config, imageFormRecord)
      return reply(config, uploadReceipt(draft, status))
    }
    const { app, root } = mountImageForm(null, undefined, draft)
    let submission
    try {
      await settle()
      descendants(root, 'ElUpload')[0]['onUpdate:fileList']([{
        name: draft.upload.fileName, raw: new File(['abc'], draft.upload.fileName),
      }])
      await settle()
      assert.equal(pendingDigest.mock.callCount(), 1)
      submission = findButton(root, '继续上传').onClick()
      await settle()
      assert.equal(findButton(root, '关闭').disabled, true)

      if (action === '暂停') {
        await findButton(root, '暂停上传').onClick()
        assert.match(nodeText(root), /上传已暂停/u)
      } else {
        findButton(root, '取消本次上传').onClick()
        await settle()
        await findButton(root, '确认取消上传').onClick()
        assert.match(nodeText(root), /本次上传已取消/u)
      }
      await settle()
      assert.equal(findButton(root, '关闭').disabled, false)
      assert.deepEqual(requests, [
        ['get', url], ['get', url], action === '暂停' ? ['post', `${url}/pause`] : ['delete', url],
      ])

      digest.resolve()
      await submission
      if (action === '暂停') {
        await findButton(root, '继续上传').onClick()
        assert.match(nodeText(root), /影像已保存/u)
        assert.equal(pendingDigest.mock.callCount(), 2)
      }
    } finally {
      app.unmount()
      digest.resolve()
      await submission
    }
  })
}

test('网络中断但系统仍报告在线时，恢复后核对并只补未确认的尾片', async t => {
  const browser = Object.assign(new EventTarget(), { navigator: { onLine: true } })
  globalThis.window = browser
  t.after(() => { delete globalThis.window })
  t.mock.timers.enable({ apis: ['setInterval'] })
  const draft = recoveryDraft()
  Object.assign(draft.upload, { chunkSize: 2, totalChunks: 2, fileHash: '900150983cd24fb0d6963f7d28e17f72' })
  const url = `/images/uploads/${draft.upload.uploadId}`
  const requests = []
  let reachable = true
  let outageStarted = false
  respond = async config => {
    requests.push([config.method, config.url])
    if (config.method === 'put' && !outageStarted) {
      outageStarted = true
      reachable = false
    }
    if (!reachable) throw new axios.AxiosError('Network Error', axios.AxiosError.ERR_NETWORK, config)
    if (config.url === `${url}/chunks/1`) {
      assert.equal(await config.data.get('chunk').text(), 'c')
      return reply(config, uploadReceipt(draft, 'awaiting_confirmation', [0, 1]))
    }
    if (config.url === '/images') return reply(config, imageFormRecord)
    return reply(config, uploadReceipt(draft, 'uploading', [0]))
  }
  const { app, root } = mountImageForm(null, undefined, draft)
  try {
    await settle()
    descendants(root, 'ElUpload')[0]['onUpdate:fileList']([{
      name: draft.upload.fileName, raw: new File(['abc'], draft.upload.fileName),
    }])
    await settle()
    await findButton(root, '继续上传').onClick()
    await settle()
    t.mock.timers.tick(1000)
    await settle()
    assert.equal(requests.filter(([method]) => method === 'put').length, 1)
    reachable = true
    const afterOutage = requests.length
    t.mock.timers.tick(1000)
    await settle()
    await settle()
    assert.deepEqual(requests.slice(afterOutage), [
      ['get', url], ['get', url], ['post', '/images/uploads'], ['put', `${url}/chunks/1`], ['post', '/images'],
    ])
    assert.match(nodeText(root), /影像已保存/u)
  } finally {
    app.unmount()
  }
})

test('迟到的 PUT 回执不会覆盖轮询进度，服务端清空分片仍会更新', async t => {
  globalThis.window = Object.assign(new EventTarget(), { navigator: { onLine: true } })
  t.after(() => { delete globalThis.window })
  t.mock.timers.enable({ apis: ['setInterval'] })
  const draft = recoveryDraft()
  Object.assign(draft.upload, { chunkSize: 1, totalChunks: 3, fileHash: '900150983cd24fb0d6963f7d28e17f72' })
  const firstChunk = Promise.withResolvers()
  const remainingChunks = Promise.withResolvers()
  let serverChunks = []
  let puts = 0
  respond = async config => {
    if (config.method === 'put') {
      puts += 1
      if (config.url.endsWith('/chunks/0')) {
        await firstChunk.promise
        return reply(config, uploadReceipt(draft, 'uploading', [0]))
      }
      await remainingChunks.promise
    }
    return reply(config, uploadReceipt(draft, 'uploading', serverChunks))
  }
  const { app, root } = mountImageForm(null, undefined, draft)
  try {
    await settle()
    descendants(root, 'ElUpload')[0]['onUpdate:fileList']([{
      name: draft.upload.fileName, raw: new File(['abc'], draft.upload.fileName),
    }])
    await settle()
    void findButton(root, '继续上传').onClick()
    await settle()
    assert.equal(puts, 3)

    serverChunks = [0, 1]
    t.mock.timers.tick(1000)
    await settle()
    assert.match(nodeText(root), /已传 2 B \/ 3 B/u)
    firstChunk.resolve()
    await settle()
    assert.match(nodeText(root), /已传 2 B \/ 3 B/u)

    serverChunks = []
    t.mock.timers.tick(1000)
    await settle()
    assert.match(nodeText(root), /已传 0 B \/ 3 B/u)
  } finally {
    app.unmount()
    firstChunk.resolve()
    remainingChunks.resolve()
    await settle()
  }
})

test('同编号两页同步暂停，迟到的查询不能覆盖本页新状态', async t => {
  globalThis.window = Object.assign(new EventTarget(), { navigator: { onLine: true } })
  t.after(() => { delete globalThis.window })
  t.mock.timers.enable({ apis: ['setInterval'] })
  const draft = recoveryDraft()
  const url = `/images/uploads/${draft.upload.uploadId}`
  const delayed = Promise.withResolvers()
  let status = 'uploading'
  let reads = 0
  respond = async config => {
    if (config.method === 'get') {
      assert.equal(config.url, url)
      if (++reads === 3) {
        await delayed.promise
        return reply(config, uploadReceipt(draft, 'uploading'))
      }
    }
    if (config.url === `${url}/pause`) status = 'paused'
    return reply(config, uploadReceipt(draft, status))
  }
  const first = mountImageForm(null, undefined, draft)
  const other = mountImageForm(null, undefined, draft)
  try {
    await settle()
    t.mock.timers.tick(1000)
    await settle()
    assert.equal(reads, 4)
    await findButton(first.root, '暂停上传').onClick()
    delayed.resolve()
    await settle()
    assert.match(nodeText(first.root), /已暂停/u)
    t.mock.timers.tick(1000)
    await settle()
    assert.match(nodeText(other.root), /已暂停/u)
  } finally {
    delayed.resolve()
    first.app.unmount()
    other.app.unmount()
  }
})

test('取消二次确认期间若另一页已取消，本页关闭确认且不再发送取消请求', async t => {
  globalThis.window = Object.assign(new EventTarget(), { navigator: { onLine: true } })
  t.after(() => { delete globalThis.window })
  const draft = recoveryDraft()
  const checked = Promise.withResolvers()
  let status = 'uploading'
  respond = async config => {
    assert.equal(config.method, 'get')
    if (status === 'cancelled') checked.resolve()
    return reply(config, uploadReceipt(draft, status))
  }
  const { app, root } = mountImageForm(null, undefined, draft)
  try {
    await settle()
    findButton(root, '取消本次上传').onClick()
    await settle()
    assert.ok(findButton(root, '确认取消上传'))
    status = 'cancelled'
    await checked.promise
    await settle()
    assert.match(nodeText(root), /本次上传已取消/u)
    assert.equal(findButton(root, '确认取消上传'), undefined)
  } finally {
    app.unmount()
  }
})

test('重新打开上传表单时精确查回保存结果，无需选择文件或重试保存', async context => {
  for (const [resultState, message] of [
    ['current', /影像已保存（编号 529）/u],
    ['replaced', /影像（编号 529）的原图后来已被替换/u],
    ['deleted', /本次上传保存的影像（编号 529）已删除/u],
  ]) {
    await context.test(resultState, async () => {
      const draft = recoveryDraft()
      const queries = []
      respond = async config => {
        queries.push([config.method, config.url])
        return reply(config, {
          ...uploadReceipt(draft, 'saved'), resultImageId: 529, resultContentVersion: 'c'.repeat(32), resultState,
        })
      }
      const { app, root } = mountImageForm(null, undefined, draft)
      try {
        await settle()
        assert.deepEqual(queries, [['get', `/images/uploads/${draft.upload.uploadId}`]])
        assert.match(nodeText(root), message)
        assert.doesNotMatch(nodeText(root), /请重新选择原文件/u)
        assert.equal(descendants(root, 'ElUpload').length, 0)
      } finally {
        app.unmount()
      }
    })
  }
})

test('取消已被接手的上传时仍显示真实保存阶段', async () => {
  const draft = recoveryDraft()
  const requests = []
  respond = async config => {
    requests.push([config.method, config.url])
    return reply(config, uploadReceipt(draft, config.method === 'delete' ? 'processing' : 'uploading'))
  }
  const { app, root } = mountImageForm(null, undefined, draft)
  try {
    await settle()
    assert.match(nodeText(root), /已传 0 B \/ 3 B/u)
    findButton(root, '取消本次上传').onClick()
    await settle()
    assert.deepEqual(requests, [['get', `/images/uploads/${draft.upload.uploadId}`]])
    findButton(root, '保留上传').onClick()
    await settle()
    assert.equal(findButton(root, '确认取消上传'), undefined)
    findButton(root, '取消本次上传').onClick()
    await settle()
    await findButton(root, '确认取消上传').onClick()
    await settle()
    assert.match(nodeText(root), /服务器已接手，正在保存影像/u)
    assert.equal(findButton(root, '继续上传'), undefined)
    assert.equal(findButton(root, '取消本次上传'), undefined)
    assert.ok(findButton(root, '查看上传状态'))
    const url = `/images/uploads/${draft.upload.uploadId}`
    assert.deepEqual(requests, [['get', url], ['delete', url]])
  } finally {
    app.unmount()
  }
})

test('待确认的上传显示已收齐的原文件，无需选择文件即可按原编号保存', async () => {
  const draft = recoveryDraft()
  const requests = []
  respond = async config => {
    requests.push(config)
    return reply(config, config.url === '/images' ? imageFormRecord
      : uploadReceipt(draft, 'awaiting_confirmation', [0]))
  }
  const { app, root } = mountImageForm(null, undefined, draft)
  try {
    await settle()
    assert.match(nodeText(root), /original\.tif/u)
    assert.match(nodeText(root), /分片已收齐/u)
    assert.equal(descendants(root, 'ElUpload').length, 0)
    await findButton(root, '确认保存').onClick()
    await settle()
    const url = `/images/uploads/${draft.upload.uploadId}`
    assert.deepEqual(requests.map(config => [config.method, config.url]), [
      ['get', url], ['get', url], ['post', '/images/uploads'], ['post', '/images'],
    ])
    assert.equal(requests[3].data.get('uploadId'), draft.upload.uploadId)
    assert.match(nodeText(root), /影像已保存（编号 7）/u)
  } finally {
    app.unmount()
  }
})

for (const processingBeforeFailure of [false, true]) {
  const order = processingBeforeFailure ? '先查到受理' : '先发现响应丢失'
  test(`保存响应丢失时以轮询状态为准（${order}）`, async t => {
    globalThis.window = Object.assign(new EventTarget(), { navigator: { onLine: true } })
    t.after(() => { delete globalThis.window })
    t.mock.timers.enable({ apis: ['setInterval'] })
    const draft = recoveryDraft()
    const saveResponse = Promise.withResolvers()
    let status = 'awaiting_confirmation'
    let saves = 0
    respond = async config => {
      if (config.url === '/images') {
        saves += 1
        assert.equal(config.data.get('uploadId'), draft.upload.uploadId)
        await saveResponse.promise
        throw new axios.AxiosError('Network Error', axios.AxiosError.ERR_NETWORK, config)
      }
      if (status === 'saved') return reply(config, {
        ...uploadReceipt(draft, status), resultImageId: 7, resultContentVersion: imageFormRecord.content_version,
        resultState: 'current',
      })
      return reply(config, uploadReceipt(draft, status, [0]))
    }
    const { app, root } = mountImageForm(null, undefined, draft)
    try {
      await settle()
      void findButton(root, '确认保存').onClick()
      await settle()
      assert.equal(saves, 1)
      assert.match(nodeText(root), /等待保存确认.*留在本页/u)
      if (!processingBeforeFailure) {
        saveResponse.resolve()
        await settle()
        assert.match(nodeText(root), /暂时无法确认本次上传结果/u)
      }

      status = 'processing'
      t.mock.timers.tick(1000)
      await settle()
      saveResponse.resolve()
      await settle()
      assert.match(nodeText(root), /服务器已接手，正在保存影像/u)
      assert.doesNotMatch(nodeText(root), /暂时无法确认本次上传结果/u)
      assert.equal(findButton(root, '确认保存'), undefined)
      assert.equal(findButton(root, '取消本次上传'), undefined)

      status = 'saved'
      t.mock.timers.tick(1000)
      await settle()
      assert.match(nodeText(root), /影像已保存（编号 7）/u)
      assert.equal(saves, 1)
    } finally {
      app.unmount()
      saveResponse.resolve()
      await settle()
    }
  })
}

test('初始化请求未到达时能确认取消同一个上传编号', async () => {
  const draft = recoveryDraft()
  const requests = []
  let registered = false
  respond = async config => {
    requests.push([config.method, config.url])
    if (config.method === 'post') {
      const created = JSON.parse(config.data)
      assert.equal(created.uploadId, draft.upload.uploadId)
      registered = true
      return reply(config, uploadReceipt(draft, 'uploading'))
    }
    if (!registered) return { config, status: 404, data: { code: 404, data: {} } }
    return reply(config, uploadReceipt(draft, 'cancelled'))
  }
  const { app, root } = mountImageForm(null, undefined, draft)
  try {
    await settle()
    assert.match(nodeText(root), /尚未确认本次上传结果/u)
    findButton(root, '取消本次上传').onClick()
    await settle()
    await findButton(root, '确认取消上传').onClick()
    await settle()
    assert.match(nodeText(root), /本次上传已取消/u)
    const url = `/images/uploads/${draft.upload.uploadId}`
    assert.deepEqual(requests, [['get', url], ['delete', url], ['post', '/images/uploads'], ['delete', url]])
  } finally {
    app.unmount()
  }
})

test('服务器确认本次上传过期后保留资料，用新编号提交原替换目标', async () => {
  const draft = recoveryDraft()
  Object.assign(draft.upload, { purpose: 'replace', targetImageId: 7, targetImageVersion: imageFormRecord.image_version })
  const requests = []
  respond = async config => {
    requests.push(config)
    if (config.url === '/images/7/mutation-preview') return imageMutationPreview(config)
    if (config.method === 'get') return reply(config, uploadReceipt(draft, 'expired'))
    return reply(config, config.method === 'post' ? uploadStarted(config) : imageFormRecord)
  }
  const { app, root } = mountImageForm(null, undefined, draft)
  try {
    await settle()
    assert.match(nodeText(root), /已过期，服务器确认未保存。已保留资料/u)
    const file = new File(['reupload'], draft.upload.fileName)
    descendants(root, 'ElUpload')[0]['onUpdate:fileList']([{ name: file.name, raw: file }])
    await settle()
    await findButton(root, '确认替换原图').onClick()
    await settle()
    assert.deepEqual(requests.map(config => [config.method, config.url]), [
      ['get', `/images/uploads/${draft.upload.uploadId}`], ['get', '/images/7/mutation-preview'],
      ['post', '/images/uploads'], ['put', '/images/7'],
    ])
    const created = JSON.parse(requests[2].data)
    assert.notEqual(created.uploadId, draft.upload.uploadId)
    assert.equal(created.targetImageId, 7)
    assert.equal(created.targetImageVersion, imageFormRecord.image_version)
    assert.equal(requests[3].data.get('uploadId'), created.uploadId)
    assert.equal(requests[3].data.get('imageName'), draft.metadata.imageName)
    assert.equal(requests[3].data.get('resolutionY'), draft.metadata.resolutionY)
  } finally {
    app.unmount()
  }
})

test('从区县名称搜索，候选显示完整层级和代码，选中后随编辑提交区划版本', async () => {
  const division = { value: '320612', label: '江苏省南通市通州区', source: 'division', version: '2025-12-31', provider: '民政部', updated_at: '2026-12-29' }
  const sameName = { ...division, value: '110112', label: '北京市通州区' }
  const writes = []
  respond = async config => {
    if (config.url === '/images/suggestions') {
      assert.deepEqual(config.params, { field: 'regionCode', q: '通州区' })
      return reply(config, { items: [division, sameName] })
    }
    if (config.method === 'put') writes.push(config.data)
    return reply(config, imageFormRecord)
  }
  const { app, root } = mountImageForm()
  try {
    await settle()
    const input = () => imageOptionalInput(root, 'regionCode')
    await input().onInput('通州区')
    await settle()
    const options = descendants(input(), 'li')
    assert.match(nodeText(options[0]), /江苏省.*南通市.*通州区.*320612/u)
    assert.match(nodeText(options[1]), /北京市.*通州区.*110112/u)
    options[0].onClick()
    await settle()
    assert.equal(input().modelValue, '320612')
    assert.match(nodeText(imageFormField(root, 'regionCode')), /江苏省.*南通市.*通州区/u)
    const confirm = descendants(root, 'ElButton').find(node => nodeText(node).trim() === '确认')
    await confirm.onClick()
    assert.equal(writes.length, 1)
    assert.equal(writes[0].get('regionCode'), '320612')
    assert.equal(writes[0].get('regionVersion'), '2025-12-31')
  } finally {
    app.unmount()
  }
})

test('候选查询失败后仍可保存手填项目代码', async () => {
  const record = { ...imageFormRecord, region_code: '320612', region_name: '江苏省南通市通州区' }
  const writes = []
  respond = async config => {
    if (config.url === '/images/suggestions') throw new axios.AxiosError('Network Error', axios.AxiosError.ERR_NETWORK, config)
    if (config.method === 'put') writes.push(config.data)
    return reply(config, record)
  }
  const { app, root } = mountImageForm(record)
  try {
    await settle()
    const field = () => imageFormField(root, 'regionCode')
    const input = () => imageOptionalInput(root, 'regionCode')
    await input().onFocus()
    await settle()
    assert.match(nodeText(field()), /暂时无法读取候选项，可直接填写/u)
    assert.equal(input().modelValue, '320612')
    await input().onInput('NT-001')
    await settle()
    assert.equal(input().modelValue, 'NT-001')
    assert.doesNotMatch(nodeText(field()), /江苏省/u)
    const confirm = descendants(root, 'ElButton').find(node => nodeText(node).trim() === '确认')
    await confirm.onClick()
    assert.equal(writes.length, 1)
    assert.equal(writes[0].get('regionCode'), 'NT-001')
    assert.equal(writes[0].has('regionVersion'), false)
  } finally {
    app.unmount()
  }
})

test('重选同代码的个人值时不提交前一次区划版本', async () => {
  const division = { value: '320612', label: '江苏省南通市通州区', source: 'division', version: '2025-12-31', provider: '民政部', updated_at: '2026-12-29' }
  const personal = { value: '320612', label: '320612', source: 'personal', version: null, provider: null, updated_at: null }
  let save
  respond = async config => {
    if (config.url === '/images/suggestions') return reply(config, { items: [division, personal] })
    if (config.method === 'put') save = config.data
    return reply(config, imageFormRecord)
  }
  const { app, root } = mountImageForm()
  try {
    await settle()
    const input = () => imageOptionalInput(root, 'regionCode')
    await input().onFocus()
    await settle()
    descendants(input(), 'li').find(option => nodeText(option).includes('通州区')).onClick()
    await settle()
    await input().onFocus()
    await settle()
    descendants(input(), 'li').find(option => nodeText(option).includes('常用')).onClick()
    await settle()
    assert.doesNotMatch(nodeText(imageFormField(root, 'regionCode')), /通州区/u)
    const confirm = descendants(root, 'ElButton').find(node => nodeText(node).trim() === '确认')
    await confirm.onClick()
    assert.equal(save.get('regionCode'), '320612')
    assert.equal(save.has('regionVersion'), false)
  } finally {
    app.unmount()
  }
})

test('旧影像显式改选同代码的个人值时允许清除原区划快照', async () => {
  const record = { ...imageFormRecord, region_code: '320612', region_name: '江苏省南通市通州区' }
  const personal = { value: '320612', label: '320612', source: 'personal', version: null, provider: null, updated_at: null }
  let save
  respond = async config => {
    if (config.url === '/images/suggestions') return reply(config, { items: [personal] })
    if (config.method === 'put') save = config.data
    return reply(config, record)
  }
  const { app, root } = mountImageForm(record)
  try {
    await settle()
    const input = () => imageOptionalInput(root, 'regionCode')
    await input().onFocus()
    await settle()
    descendants(input(), 'li')[0].onClick()
    await settle()
    assert.equal(input().modelValue, '320612')
    assert.doesNotMatch(nodeText(imageFormField(root, 'regionCode')), /通州区/u)
    const confirm = descendants(root, 'ElButton').find(node => nodeText(node).trim() === '确认')
    await confirm.onClick()
    assert.equal(save.get('regionCode'), '320612')
    assert.equal(save.get('regionVersion'), '')
  } finally {
    app.unmount()
  }
})

test('切换账号清除旧常用值，晚到的候选无法覆盖新账号结果', async () => {
  const oldSearch = Promise.withResolvers()
  const oldReply = Promise.withResolvers()
  const personal = value => ({ value, label: value, source: 'personal', version: null, provider: null, updated_at: null })
  respond = async config => {
    if (config.url !== '/images/suggestions') return reply(config, imageFormRecord)
    assert.deepEqual(config.params, { field: 'satellite', q: '' })
    if (config.headers.Authorization === 'Bearer first') {
      oldSearch.resolve(config.signal)
      return reply(config, await oldReply.promise)
    }
    assert.equal(config.headers.Authorization, 'Bearer next')
    return reply(config, { items: [personal('乙的卫星')] })
  }
  const { app, root, users } = mountImageForm(imageFormRecord, { token: 'first', userInfo: { id: 1 } })
  try {
    await settle()
    const input = () => imageOptionalInput(root, 'satellite')
    void input().onFocus()
    const oldSignal = await oldSearch.promise
    users.startSession({ token: 'next', userInfo: { id: 2 } }, users.sessionVersion)
    await settle()
    assert.equal(oldSignal.aborted, true)
    await input().onFocus()
    oldReply.resolve({ items: [personal('甲的卫星')] })
    await settle()
    const options = descendants(input(), 'li').map(nodeText)
    assert.equal(options.length, 1)
    assert.match(options[0], /乙的卫星.*常用/u)
  } finally {
    oldReply.resolve({ items: [] })
    app.unmount()
  }
})

function enterReplacementMetadata(root) {
  const inputs = descendants(root, 'ElFormItem')
  for (const axis of ['resolutionX', 'resolutionY']) {
    const field = inputs.find(item => item.prop === axis)
    descendants(field, 'ElInput')[0]['onUpdate:modelValue']('5')
  }
  descendants(root, 'ElDatePicker')[0]['onUpdate:modelValue']('2026-01-01')
}

test('选图后预填资料并准备摘要，确认上传时复用摘要并接受手改数值', async context => {
  const requests = []
  respond = async config => {
    requests.push(config)
    return reply(config, config.url === '/images/uploads'
      ? uploadStarted(config)
      : imageFormRecord)
  }
  const bytes = writeArrayBuffer(new Uint8Array(4), {
    width: 2, height: 2, ModelPixelScale: [0.812345, 1.2, 0],
    GTModelTypeGeoKey: 1, ProjectedCSTypeGeoKey: 32651, ProjLinearUnitsGeoKey: 9001,
    DateTime: '2026:12:18 14:00:00',
  })
  const digest = context.mock.method(crypto.subtle, 'digest', async (_, input) =>
    Uint8Array.from(createHash('sha256').update(new Uint8Array(input)).digest()).buffer)
  const fileHash = createHash('sha256').update(createHash('sha256').update(new Uint8Array(bytes)).digest()).digest('hex')
  const { app, root } = mountImageForm(null)
  try {
    const field = prop => descendants(root, 'ElFormItem').find(item => item.prop === prop)
    const input = prop => descendants(field(prop), 'ElInput')[0]
    const file = new File([bytes], '南通原图.TIFF')
    const upload = descendants(root, 'ElUpload')[0]
    upload['onUpdate:fileList']([{ name: file.name, raw: file }])
    await settle()
    assert.equal(requests.length, 0)
    assert.equal(digest.mock.callCount(), 2)
    assert.equal(input('imageName').modelValue, '南通原图')
    assert.equal(input('resolutionX').modelValue, '0.8123')
    assert.equal(input('resolutionY').modelValue, '1.2')
    assert.match(descendants(field('resolutionX'), 'div').map(node => node.text).join(' '), /0\.812345.*建议.*0\.8123/u)
    const date = descendants(root, 'ElDatePicker')[0]
    assert.equal(date.modelValue, '')
    input('resolutionX')['onUpdate:modelValue']('0.9')
    date['onUpdate:modelValue']('2026-06-15')
    const confirm = descendants(root, 'ElButton').find(node => node.children.some(child => child.text?.trim() === '确认上传'))
    await confirm.onClick()
    assert.deepEqual(requests.map(config => config.url), ['/images/uploads', '/images'])
    assert.equal(JSON.parse(requests[0].data).fileHash, fileHash)
    assert.equal(digest.mock.callCount(), 2)
    assert.equal(requests[1].data.get('resolutionX'), '0.9')
    assert.equal(requests[1].data.get('resolutionY'), '1.2')
    assert.equal(requests[1].data.get('captureDate'), '2026-06-15')
  } finally {
    app.unmount()
  }
})

for (const { name, size, keys } of [
  { name: '明确使用米制单位的自定义投影 GeoTIFF', size: 0.8, keys: {
    GTModelTypeGeoKey: 32767, GeographicTypeGeoKey: 32767, GeogAngularUnitsGeoKey: 9102,
    PCSCitationGeoKey: 'ESRI PE String = PROJCS["CGCS2000 / 3-degree Gauss-Kruger zone 40"]',
    ProjLinearUnitsGeoKey: 9001,
  } },
  { name: '未显式声明单位的 WGS84 UTM GeoTIFF', size: 15, keys: {
    GTModelTypeGeoKey: 1, ProjectedCSTypeGeoKey: 32647, GeogAngularUnitsGeoKey: 9102,
  } },
]) {
  test(`预填${name}的分辨率`, async () => {
    const bytes = writeArrayBuffer(new Uint8Array(4), { width: 2, height: 2, ModelPixelScale: [size, size, 0], ...keys })
    const { app, root } = mountImageForm(null)
    try {
      const file = new File([bytes], 'projected.tif')
      descendants(root, 'ElUpload')[0]['onUpdate:fileList']([{ name: file.name, raw: file }])
      await settle()
      const field = descendants(root, 'ElFormItem').find(item => item.prop === 'resolutionX')
      assert.equal(descendants(field, 'ElInput')[0].modelValue, String(size))
      assert.match(descendants(field, 'div').map(node => node.text).join(' '), /米\/像素/u)
      assert.equal(descendants(root, 'ElCheckbox')[0]['model-value'], false)
    } finally {
      app.unmount()
    }
  })
}

test('从 TIFF 的 EXIF 原始拍摄时间预填日期', async () => {
  const tiffBytes = writeArrayBuffer(new Uint8Array(4), {
    width: 2, height: 2, DateTime: '2025:07:19 12:10:47',
  })
  // 将写入器生成的时间串改为 EXIF 子目录中的 DateTimeOriginal。
  const bytes = new Uint8Array(tiffBytes.byteLength + 18)
  bytes.set(new Uint8Array(tiffBytes))
  const view = new DataView(bytes.buffer)
  const littleEndian = view.getUint16(0) === 0x4949
  const firstIfd = view.getUint32(4, littleEndian)
  const entryCount = view.getUint16(firstIfd, littleEndian)
  const timestamp = Array.from({ length: entryCount }, (_, index) => firstIfd + 2 + index * 12)
    .find(offset => view.getUint16(offset, littleEndian) === 306)
  assert.ok(timestamp)
  const dateOffset = view.getUint32(timestamp + 8, littleEndian)
  const exifIfd = tiffBytes.byteLength
  view.setUint16(timestamp, 34665, littleEndian)
  view.setUint16(timestamp + 2, 4, littleEndian)
  view.setUint32(timestamp + 4, 1, littleEndian)
  view.setUint32(timestamp + 8, exifIfd, littleEndian)
  view.setUint16(exifIfd, 1, littleEndian)
  view.setUint16(exifIfd + 2, 36867, littleEndian)
  view.setUint16(exifIfd + 4, 2, littleEndian)
  view.setUint32(exifIfd + 6, 20, littleEndian)
  view.setUint32(exifIfd + 10, dateOffset, littleEndian)

  const { app, root } = mountImageForm(null)
  try {
    const file = new File([bytes], 'exif.tif')
    descendants(root, 'ElUpload')[0]['onUpdate:fileList']([{ name: file.name, raw: file }])
    await settle()
    assert.equal(descendants(root, 'ElDatePicker')[0].modelValue, '2025-07-19')
    const field = descendants(root, 'ElFormItem').find(item => item.prop === 'captureDate')
    assert.match(descendants(field, 'div').map(node => node.text).join(' '), /原图拍摄日期 2025-07-19.*原始拍摄时间标签.*EXIF DateTimeOriginal/u)
    descendants(root, 'ElDatePicker')[0]['onUpdate:modelValue']('2025-07-20')
    await settle()
    assert.match(descendants(field, 'div').map(node => node.text).join(' '), /原图拍摄日期 2025-07-19/u)
  } finally {
    app.unmount()
  }
})

test('换图后丢弃迟到的读取结果，保留手填值及新文件的角度依据', async () => {
  const requests = []
  respond = async config => {
    requests.push(config)
    return reply(config, imageFormRecord)
  }
  const { app, root } = mountImageForm(null)
  const firstRead = Promise.withResolvers()
  const finishReading = Promise.withResolvers()
  try {
    const field = prop => descendants(root, 'ElFormItem').find(item => item.prop === prop)
    const input = prop => descendants(field(prop), 'ElInput')[0]
    const select = file => descendants(root, 'ElUpload')[0]['onUpdate:fileList'](file ? [{ name: file.name, raw: file }] : [])
    const first = new File([writeArrayBuffer(new Uint8Array(4), {
      width: 2, height: 2, ModelPixelScale: [3, 4, 0],
      GTModelTypeGeoKey: 1, ProjectedCSTypeGeoKey: 32651, ProjLinearUnitsGeoKey: 9001,
    })], 'first.tif')
    const slice = first.slice.bind(first)
    first.slice = (...range) => {
      const bytes = slice(...range)
      return Object.assign(bytes, { arrayBuffer: async () => {
        firstRead.resolve()
        await finishReading.promise
        return Blob.prototype.arrayBuffer.call(bytes)
      } })
    }
    select(first)
    await firstRead.promise
    const confirmation = () => descendants(root, 'ElButton').find(node => node.children.some(child => child.text?.trim() === '确认上传'))
    assert.equal(confirmation().disabled, true)
    await confirmation().onClick()
    input('resolutionX')['onUpdate:modelValue']('0.7')
    select(null)
    select(new File([writeArrayBuffer(new Uint8Array(4), {
      width: 2, height: 2, ModelPixelScale: [0.001, 0.002, 0],
      GTModelTypeGeoKey: 2, GeographicTypeGeoKey: 4326, GeogAngularUnitsGeoKey: 9102,
    })], 'second.tif'))
    await settle()
    finishReading.resolve()
    await settle()
    assert.equal(requests.length, 0)
    assert.equal(input('imageName').modelValue, 'second')
    assert.equal(input('resolutionX').modelValue, '0.7')
    assert.equal(input('resolutionY').modelValue, '')
    assert.match(descendants(field('resolutionX'), 'div').map(node => node.text).join(' '), /0\.001 度\/像素/u)
    assert.match(descendants(field('resolutionY'), 'div').map(node => node.text).join(' '), /0\.002 度\/像素/u)
    assert.equal(confirmation().disabled, false)
  } finally {
    finishReading.resolve()
    app.unmount()
  }
})

test('明确缺坐标系时在文件字段阻止上传，换成头信息无法读取的文件仍可确认', async () => {
  const requests = []
  respond = async config => {
    requests.push(config)
    return reply(config, config.url === '/images/uploads'
      ? uploadStarted(config)
      : imageFormRecord)
  }
  const bytes = writeArrayBuffer(new Uint8Array(4), {
    width: 2, height: 2, GeoKeyDirectory: [1, 1, 0, 1, 1025, 0, 1, 1],
  })
  const { app, root } = mountImageForm(null)
  try {
    const field = prop => descendants(root, 'ElFormItem').find(item => item.prop === prop)
    const input = prop => descendants(field(prop), 'ElInput')[0]
    const select = file => descendants(root, 'ElUpload')[0]['onUpdate:fileList']([{ name: file.name, raw: file }])
    const confirm = () => descendants(root, 'ElButton').find(node => node.children.some(child => child.text?.trim() === '确认上传'))
    select(new File([bytes], 'missing-crs.tiff'))
    await settle()
    assert.match(field('imageFile').error, /缺少坐标系.*重新导出/u)
    assert.equal(confirm().disabled, true)
    input('resolutionX')['onUpdate:modelValue']('0.8')
    input('resolutionY')['onUpdate:modelValue']('1.2')
    descendants(root, 'ElDatePicker')[0]['onUpdate:modelValue']('2025-06-15')
    await confirm().onClick()
    assert.equal(requests.length, 0)
    select(new File(['unsupported header'], 'unknown.tiff'))
    await settle()
    assert.equal(field('imageFile').error, undefined)
    assert.equal(input('resolutionX').modelValue, '0.8')
    assert.equal(input('resolutionY').modelValue, '1.2')
    assert.match(descendants(field('resolutionX'), 'div').map(node => node.text).join(' '), /大于 0.*米\/像素.*最多 4 位小数/u)
    assert.equal(descendants(root, 'ElDatePicker')[0].modelValue, '2025-06-15')
    await confirm().onClick()
    assert.deepEqual(requests.map(config => config.url), ['/images/uploads', '/images'])
  } finally {
    app.unmount()
  }
})

test('编辑加载详情时保留同一个已上传 TIFF 列表项', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 })
  const detail = Promise.withResolvers()
  respond = async config => reply(config, await detail.promise)
  const { app, root } = mountImageForm()
  try {
    const listedFile = () => descendants(descendants(root, 'ElUpload')[0], 'span')[0]
    const originalFile = listedFile()
    assert.equal(originalFile.text, 'sample.tif')

    t.mock.timers.tick(1)
    detail.resolve({ ...imageFormRecord, image_name: '详情中的影像名称' })
    await settle()

    assert.equal(descendants(root, 'ElInput')[0].modelValue, '详情中的影像名称')
    assert.ok(listedFile() === originalFile, '详情到达时不应把同一份 TIFF 当成新的列表项')
  } finally {
    app.unmount()
    detail.resolve(imageFormRecord)
  }
})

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

test('引用阻止替换，用户可保留所选 TIFF 及资料再作为新影像上传', async () => {
  const writes = []
  respond = async config => {
    if (config.url === '/images/7/mutation-preview') return reply(config, {
      image_id: 7, image_version: imageFormRecord.image_version,
      references: [{ kind: 'binary_change', business_id: 'a'.repeat(32), task_id: null, status: 'SUCCEEDED', history_available: true }],
    })
    if (config.method === 'get') return reply(config, imageFormRecord)
    writes.push(config)
    return reply(config, config.url === '/images/uploads' ? uploadStarted(config) : { ...imageFormRecord, id: 8 })
  }
  const { app, root } = mountImageForm()
  try {
    await settle()
    const file = new File(['image'], 'new-file.tif')
    descendants(root, 'ElUpload')[0]['onUpdate:fileList']([{ name: file.name, raw: file }])
    await settle()
    enterReplacementMetadata(root)
    await findButton(root, '确认替换原图').onClick()
    await settle()
    assert.equal(writes.length, 0)
    assert.match(nodeText(root), /原图.*无法替换.*二值变化检测/u)
    assert.equal(descendants(root, 'section').find(node => node['aria-label'] === '原图替换受阻')?.focuses, 1)
    assert.deepEqual(descendants(root, 'RouterLink')[0].to, {
      name: 'ChangeHistory', query: { mode: 'binary', resultId: `binary:${'a'.repeat(32)}` },
    })
    findButton(root, '作为新影像上传').onClick()
    await settle()
    assert.equal(descendants(root, 'ElUpload')[0]['file-list'][0].raw, file)
    assert.equal(writes.length, 0)
    await findButton(root, '确认上传').onClick()
    assert.deepEqual(writes.map(config => [config.method, config.url]), [['post', '/images/uploads'], ['post', '/images']])
    assert.equal(JSON.parse(writes[0].data).purpose, 'create')
    assert.equal(writes[1].data.get('imageName'), 'new-file')
  } finally {
    app.unmount()
  }
})

test('替换保存时出现新引用，仍可选择仅修改资料', async () => {
  const writes = []
  respond = async config => {
    if (config.url === '/images/7/mutation-preview') return imageMutationPreview(config)
    if (config.method === 'get') return reply(config, imageFormRecord)
    writes.push(config)
    if (config.url === '/images/uploads') return reply(config, uploadStarted(config))
    if (config.data.has('uploadId')) {
      const { data } = imageMutationPreview(config, [
        { kind: 'identification', business_id: 'recognition-7', task_id: 21, status: 'QUEUED', history_available: false },
      ]).data
      throw new axios.AxiosError('409', axios.AxiosError.ERR_BAD_REQUEST, config, undefined, {
        config, status: 409, data: { code: 409, data: { ...data, error_code: 'IMAGE_REFERENCED' } },
      })
    }
    return reply(config, imageFormRecord)
  }
  const { app, root } = mountImageForm()
  try {
    await settle()
    const file = new File(['image'], 'new-file.tif')
    descendants(root, 'ElUpload')[0]['onUpdate:fileList']([{ name: file.name, raw: file }])
    await settle()
    enterReplacementMetadata(root)
    descendants(imageFormField(root, 'imageName'), 'ElInput')[0]['onUpdate:modelValue']('手工修改的名称')
    await findButton(root, '确认替换原图').onClick()
    await settle()
    assert.match(nodeText(root), /原图.*无法替换.*地物识别.*排队中/u)
    assert.equal(JSON.parse(writes[0].data).targetImageVersion, imageFormRecord.image_version)
    findButton(root, '仅修改资料').onClick()
    await settle()
    assert.equal(descendants(root, 'ElUpload').length, 0)
    assert.equal(writes.length, 2)
    await findButton(root, '确认').onClick()
    assert.equal(writes[2].url, '/images/7')
    assert.equal(writes[2].data.has('uploadId'), false)
    assert.equal(writes[2].data.get('imageName'), '手工修改的名称')
  } finally {
    app.unmount()
  }
})

test('找回替换受阻后仅改资料，保存超时按原影像编号核对并显示原资料', async () => {
  const draft = recoveryDraft()
  Object.assign(draft.upload, { purpose: 'replace', targetImageId: 7, targetImageVersion: imageFormRecord.image_version })
  const getPaths = []
  const writes = []
  respond = async config => {
    if (config.method === 'get') {
      getPaths.push(config.url)
      if (config.url === `/images/uploads/${draft.upload.uploadId}`) return reply(config, uploadReceipt(draft, 'awaiting_confirmation', [0]))
      if (config.url === '/images/7') return reply(config, { ...imageFormRecord, satellite: '目标卫星' })
      return reply(config, page(config.params, [{ ...imageFormRecord, id: 8, satellite: '同名影像的卫星' }]))
    }
    if (config.url === '/images/uploads') {
      const { data } = imageMutationPreview(config, [
        { kind: 'identification', business_id: 'recognition-7', task_id: 21, status: 'QUEUED', history_available: false },
      ]).data
      throw new axios.AxiosError('409', axios.AxiosError.ERR_BAD_REQUEST, config, undefined, {
        config, status: 409, data: { code: 409, data: { ...data, error_code: 'IMAGE_REFERENCED' } },
      })
    }
    writes.push(config)
    throw new axios.AxiosError('timeout', axios.AxiosError.ETIMEDOUT, config)
  }
  const { app, root } = mountImageForm(null, undefined, draft)
  try {
    await settle()
    await findButton(root, '确认保存').onClick()
    await settle()
    findButton(root, '仅修改资料').onClick()
    await settle()
    await findButton(root, '确认').onClick()
    await settle()
    assert.deepEqual(writes.map(config => [config.method, config.url, config.data.has('uploadId')]), [['put', '/images/7', false]])
    assert.match(nodeText(root), /暂时无法确认影像是否已保存/u)

    const previouslyRead = getPaths.length
    await findButton(root, '查看影像列表').onClick()
    await settle()
    assert.deepEqual(getPaths.slice(previouslyRead), ['/images/7'])
    assert.match(nodeText(root), /卫星 目标卫星/u)
  } finally {
    app.unmount()
  }
})

test('过期替换的目标已删除时保留资料和已选 TIFF，允许另作新影像上传', async () => {
  const draft = recoveryDraft()
  Object.assign(draft.upload, { purpose: 'replace', targetImageId: 7, targetImageVersion: imageFormRecord.image_version })
  const writes = []
  respond = async config => {
    if (config.url === '/images/7/mutation-preview') {
      throw new axios.AxiosError('404', axios.AxiosError.ERR_BAD_REQUEST, config, undefined, {
        config, status: 404, data: { code: 404, data: { error_code: 'RESOURCE_NOT_FOUND' } },
      })
    }
    if (config.method === 'get') return reply(config, uploadReceipt(draft, 'expired'))
    writes.push(config)
    return reply(config, config.url === '/images/uploads' ? uploadStarted(config) : { ...imageFormRecord, id: 8 })
  }
  const { app, root } = mountImageForm(null, undefined, draft)
  try {
    await settle()
    const file = new File(['reupload'], draft.upload.fileName)
    descendants(root, 'ElUpload')[0]['onUpdate:fileList']([{ name: file.name, raw: file }])
    await settle()
    await findButton(root, '确认替换原图').onClick()
    await settle()
    assert.match(nodeText(root), /目标影像已删除/u)
    assert.equal(findButton(root, '确认替换原图'), undefined)
    assert.equal(writes.length, 0)
    findButton(root, '作为新影像上传').onClick()
    await settle()
    assert.equal(descendants(root, 'ElUpload')[0]['file-list'][0].raw, file)
    await findButton(root, '确认上传').onClick()
    assert.deepEqual(writes.map(config => [config.method, config.url]), [['post', '/images/uploads'], ['post', '/images']])
    assert.equal(writes[1].data.get('imageName'), draft.metadata.imageName)
  } finally {
    app.unmount()
  }
})

test('替换影像等待磁盘时解释排队和留页要求，开始保存后更新提示', async t => {
  const success = t.mock.method(ElMessage, 'success')
  const save = Promise.withResolvers()
  const statusRequests = []
  const record = Promise.withResolvers()
  respond = config => {
    if (config.url === '/images/7/mutation-preview') return Promise.resolve(imageMutationPreview(config))
    if (config.url === '/images/uploads') return Promise.resolve(reply(config, uploadStarted(config)))
    if (config.method === 'put') {
      save.resolve(config)
      return record.promise.then(data => reply(config, data))
    }
    if (config.url.startsWith('/heavy-tasks/')) {
      statusRequests.push(config)
      return Promise.resolve(reply(config, {
        state: statusRequests.length === 1 ? 'waiting' : 'running', reason: 'disk',
      }))
    }
    return Promise.resolve(reply(config, imageFormRecord))
  }
  const { app, root } = mountImageForm({ ...imageFormRecord, image_version: 'c'.repeat(32) })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    await settle()
    descendants(root, 'ElUpload')[0]['onUpdate:fileList']([{
      name: 'replacement.tif', raw: new File(['image'], 'replacement.tif'),
    }])
    await settle()
    enterReplacementMetadata(root)
    const button = label => descendants(root, 'ElButton').find(node => node.children.some(child => child.text?.trim() === label))
    const submission = button('确认替换原图').onClick()
    const config = await save.promise
    const id = config.headers.get('X-Heavy-Task-Id')
    assert.match(id, /^[\da-f-]{36}$/u)

    for (const message of [/服务器正在保存其他影像.*本次保存已排队.*请暂时留在本页/u, /正在保存影像.*请暂时留在本页/u]) {
      t.mock.timers.tick(1000)
      await settle()
      const status = descendants(root, 'div').find(node => node.role === 'status')
      assert.match(status.text, message)
    }
    assert.deepEqual(statusRequests.map(status => status.url), [`/heavy-tasks/${id}`, `/heavy-tasks/${id}`])
    assert.equal(button('关闭').disabled, true)
    record.resolve({ ...imageFormRecord, map_status: 'pending', map_error: null, layer_name: null })
    await submission
    await settle()
    assert.equal(descendants(root, 'div').some(node => node.role === 'status'), false)
    assert.match(success.mock.calls.at(-1).arguments[0], /原图替换成功.*可离开.*影像库.*地物识别/u)
  } finally {
    record.resolve(imageFormRecord)
    app.unmount()
  }
})

test('无边界附件的影像可以只编辑资料，保存无需查询重任务', async t => {
  const saved = Promise.withResolvers()
  const requests = []
  respond = async config => {
    requests.push(config)
    if (config.method === 'put') await saved.promise
    return reply(config, imageFormRecord)
  }
  const { app, root } = mountImageForm()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    await settle()
    const uploads = descendants(root, 'ElUpload')
    assert.equal(uploads.length, 1)
    assert.equal(uploads[0]['file-list'][0].name, 'sample.tif')
    const confirm = descendants(root, 'ElButton').find(node => node.children.some(child => child.text?.trim() === '确认'))
    const submission = confirm.onClick()
    await settle()
    t.mock.timers.tick(1000)
    await settle()
    assert.deepEqual(requests.map(request => [request.method, request.url]), [['get', '/images/7'], ['put', '/images/7']])
    assert.equal(requests[1].headers.get('X-Heavy-Task-Id'), undefined)
    assert.match(descendants(root, 'div').find(node => node.role === 'status').text, /正在保存影像/u)
    saved.resolve()
    await submission
  } finally {
    saved.resolve()
    app.unmount()
  }
})

test('编辑回显旧单值，横纵校验通过后保存双值和主动清空的选填项', async () => {
  const record = { ...imageFormRecord, satellite: '高分二号', image_type: '多光谱', region_code: 'NT-001' }
  const writes = []
  respond = async config => {
    if (config.method === 'put') writes.push(config.data)
    return reply(config, record)
  }
  const { app, root, visible } = mountImageForm(record)
  try {
    await settle()
    const field = prop => descendants(root, 'ElFormItem').find(item => item.prop === prop)
    const input = prop => {
      const item = field(prop)
      assert.ok(item, `表单应显示 ${prop} 输入项`)
      return descendants(item, 'ElInput')[0] ?? imageOptionalInput(root, prop)
    }
    const confirm = () => descendants(root, 'ElButton').find(node => node.children.some(child => child.text?.trim() === '确认'))

    assert.equal(input('resolutionX').modelValue, '5')
    assert.equal(field('resolutionY'), undefined)
    descendants(root, 'ElCheckbox')[0]['onUpdate:modelValue'](true)
    await settle()
    assert.equal(input('resolutionY').modelValue, '5')
    await input('resolutionX')['onUpdate:modelValue']('0.8123')
    for (const invalid of ['0', '-1', '0.81234', '1.2 米']) {
      await input('resolutionY')['onUpdate:modelValue'](invalid)
      await confirm().onClick()
      await settle()
      assert.match(field('resolutionY').error, /大于 0.*最多 4 位/u)
      assert.equal(writes.length, 0)
      assert.equal(visible.value, true)
      assert.equal(input('resolutionX').modelValue, '0.8123')
    }

    await input('resolutionY')['onUpdate:modelValue']('10')
    for (const optional of ['satellite', 'imageType', 'regionCode']) {
      await input(optional)['onUpdate:modelValue']('')
    }
    await confirm().onClick()
    assert.equal(writes.length, 1)
    assert.equal(writes[0].get('resolutionX'), '0.8123')
    assert.equal(writes[0].get('resolutionY'), '10')
    assert.equal(writes[0].has('resolution'), false)
    assert.equal(writes[0].has('uploadId'), false)
    for (const optional of ['satellite', 'imageType', 'regionCode']) {
      assert.equal(writes[0].get(optional), '')
    }
  } finally {
    app.unmount()
  }
})

test('只选 TIFF 即可新增影像，分片和保存各自查询进度', async t => {
  const success = t.mock.method(ElMessage, 'success')
  const chunkRequests = []
  const statusRequests = []
  const chunks = Promise.withResolvers()
  const bothChunksSent = Promise.withResolvers()
  const writeSent = Promise.withResolvers()
  const write = Promise.withResolvers()
  const received = []
  let upload
  let draft
  respond = async config => {
    if (config.url === '/images/uploads') {
      draft = { upload: JSON.parse(config.data) }
      upload = uploadStarted(config, 'uploading', [])
      return reply(config, upload)
    }
    if (config.url.startsWith('/images/uploads/')) {
      chunkRequests.push(config)
      if (chunkRequests.length === 2) bothChunksSent.resolve()
      await chunks.promise
      const index = Number(config.url.split('/').at(-1))
      received.push(index)
      return reply(config, uploadReceipt(draft, received.length === 2 ? 'awaiting_confirmation' : 'uploading', [...received]))
    }
    if (config.url === '/images') {
      writeSent.resolve(config)
      await write.promise
      return reply(config, { ...imageFormRecord, map_status: 'pending', map_error: null, layer_name: null })
    }
    statusRequests.push(config)
    if (statusRequests.length === 1) return reply(config, null)
    if (statusRequests.length === 2) return reply(config, { state: 'waiting', reason: 'upload' })
    if (statusRequests.length === 3) throw new axios.AxiosError('Network Error', axios.AxiosError.ERR_NETWORK, config)
    return reply(config, { state: 'waiting', reason: 'disk' })
  }
  const { app, root } = mountImageForm(null)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  try {
    const [name, resolutionX] = descendants(root, 'ElInput')
    name['onUpdate:modelValue']('新影像')
    resolutionX['onUpdate:modelValue']('0.8')
    descendants(root, 'ElDatePicker')[0]['onUpdate:modelValue']('2026-01-01')
    const uploads = descendants(root, 'ElUpload')
    assert.equal(uploads.length, 1)
    const [imageInput] = uploads
    imageInput['onUpdate:fileList']([{
      name: 'large.tif', raw: new File([new Uint8Array(32 * 1024 * 1024 + 1)], 'large.tif'),
    }])
    await settle()
    descendants(root, 'ElCheckbox')[0]['onUpdate:modelValue'](false)
    const confirm = descendants(root, 'ElButton').find(node => node.children.some(child => child.text?.trim() === '确认上传'))
    const submission = confirm.onClick()
    await bothChunksSent.promise
    const taskId = chunkRequests[0].headers.get('X-Heavy-Task-Id')
    assert.match(taskId, /^[\da-f-]{36}$/u)
    assert.equal(chunkRequests[1].headers.get('X-Heavy-Task-Id'), taskId)
    const statusText = () => descendants(root, 'div').find(node => node.role === 'status')?.text
    for (const message of [/正在上传影像/u, /有影像分片在排队.*请暂时留在本页/u, /正在上传影像/u]) {
      t.mock.timers.tick(1000)
      await settle()
      assert.match(statusText(), message)
    }
    assert.deepEqual(statusRequests.map(request => request.url), Array(3).fill(`/heavy-tasks/${taskId}`))
    chunks.resolve()
    const save = await writeSent.promise
    assert.equal(save.data.get('uploadId'), upload.uploadId)
    assert.equal(save.data.get('resolutionX'), '0.8')
    assert.equal(save.data.get('resolutionY'), '0.8')
    for (const optional of ['satellite', 'imageType', 'regionCode']) {
      assert.equal(save.data.get(optional), '')
    }
    assert.equal(save.data.has('boundaryFiles'), false)
    const saveTaskId = save.headers.get('X-Heavy-Task-Id')
    assert.match(saveTaskId, /^[\da-f-]{36}$/u)
    assert.notEqual(saveTaskId, taskId)
    t.mock.timers.tick(1000)
    await settle()
    assert.equal(statusRequests.at(-1).url, `/heavy-tasks/${saveTaskId}`)
    assert.match(statusText(), /本次保存已排队/u)
    write.resolve()
    await submission
    t.mock.timers.tick(1000)
    await settle()
    assert.equal(statusText(), undefined)
    assert.equal(statusRequests.length, 4)
    assert.match(success.mock.calls.at(-1).arguments[0], /影像上传成功.*可离开.*影像库.*地物识别/u)
  } finally {
    chunks.resolve()
    write.resolve()
    app.unmount()
  }
})

test('新增时超长资料要先改正，保留原文和 TIFF 再提交', async () => {
  const file = new File(['image'], 'sample.tif')
  const requests = []
  respond = async config => {
    requests.push(config)
    return reply(config, config.url === '/images/uploads'
      ? uploadStarted(config)
      : imageFormRecord)
  }
  const { app, root } = mountImageForm(null)
  try {
    const field = prop => descendants(root, 'ElFormItem').find(item => item.prop === prop)
    const input = prop => descendants(field(prop), 'ElInput')[0] ?? imageOptionalInput(root, prop)
    const upload = () => descendants(root, 'ElUpload')[0]
    const confirm = () => descendants(root, 'ElButton').find(node => node.children.some(child => child.text?.trim() === '确认上传'))
    const metadata = {
      imageName: ` ${'图'.repeat(252)}🌾 `,
      satellite: '星'.repeat(200),
      imageType: '多'.repeat(50),
      regionCode: ` ${'区'.repeat(18)} `,
    }
    for (const [prop, value] of Object.entries(metadata)) input(prop)['onUpdate:modelValue'](value)
    input('resolutionX')['onUpdate:modelValue']('0.8')
    descendants(root, 'ElDatePicker')[0]['onUpdate:modelValue']('2026-01-01')
    upload()['onUpdate:fileList']([{ name: file.name, raw: file }])
    await settle()
    descendants(root, 'ElCheckbox')[0]['onUpdate:modelValue'](false)

    for (const [prop, limit] of [['imageName', 255], ['satellite', 200], ['imageType', 50], ['regionCode', 20]]) {
      const tooLong = ` ${metadata[prop]}`
      input(prop)['onUpdate:modelValue'](tooLong)
      await confirm().onClick()
      await settle()
      assert.equal(requests.length, 0, `${prop} 超长时不应开始传输`)
      assert.match(field(prop).error, new RegExp(`最多 ${limit} 个字符`, 'u'))
      assert.equal(input(prop).modelValue, tooLong)
      assert.equal(upload()['file-list'][0].raw, file)
      input(prop)['onUpdate:modelValue'](metadata[prop])
    }

    await confirm().onClick()
    assert.deepEqual(requests.map(config => config.url), ['/images/uploads', '/images'])
    for (const [prop, value] of Object.entries(metadata)) assert.equal(requests[1].data.get(prop), value)
  } finally {
    app.unmount()
  }
})

test('编辑异轴影像自动展开分辨率，并在服务端拒绝纵向值后保留表单', async () => {
  const record = { ...imageFormRecord, resolution: null, resolution_x: 0.8, resolution_y: 1.2 }
  const message = '纵向分辨率请填写大于 0 的数字，最多 4 位小数。'
  respond = async config => config.method === 'get' ? reply(config, record) : {
    config,
    status: 200,
    data: { code: 422, message, data: { error_code: 'INVALID_FIELD', field: 'resolutionY' } },
  }
  const { app, root } = mountImageForm(record)
  try {
    await settle()
    const field = prop => descendants(root, 'ElFormItem').find(item => item.prop === prop)
    const input = prop => descendants(field(prop), 'ElInput')[0]
    assert.equal(descendants(root, 'ElCheckbox')[0]['model-value'], true)
    assert.equal(input('resolutionX').modelValue, '0.8')
    assert.equal(input('resolutionY').modelValue, '1.2')
    const confirm = descendants(root, 'ElButton').find(node => node.children.some(child => child.text?.trim() === '确认'))
    await confirm.onClick()
    await settle()
    assert.equal(field('resolutionY').error, message)
    assert.equal(input('resolutionX').modelValue, '0.8')
    assert.equal(input('resolutionY').modelValue, '1.2')
  } finally {
    app.unmount()
  }
})

test('只改名称仍原样保存大数分辨率中不同的末位小数', async () => {
  const resolutionX = '10000000000000.0001'
  const resolutionY = '10000000000000.0002'
  const record = { ...imageFormRecord, resolution: null, resolution_x: resolutionX, resolution_y: resolutionY }
  let save
  respond = async config => {
    if (config.method === 'put') save = config.data
    return reply(config, record)
  }
  const { app, root } = mountImageForm(record)
  try {
    await settle()
    descendants(root, 'ElInput')[0]['onUpdate:modelValue']('新名称')
    const confirm = descendants(root, 'ElButton').find(node => node.children.some(child => child.text?.trim() === '确认'))
    await confirm.onClick()
    assert.equal(save.get('imageName'), '新名称')
    assert.equal(save.get('resolutionX'), resolutionX)
    assert.equal(save.get('resolutionY'), resolutionY)
  } finally {
    app.unmount()
  }
})

test('只改其他资料时回显历史区划名称和代码，保存时保留历史选择', async () => {
  const record = { ...imageFormRecord, region_code: '320612', region_name: '江苏省南通市历史名称' }
  let save
  respond = async config => {
    if (config.method === 'put') save = config.data
    return reply(config, record)
  }
  const { app, root } = mountImageForm(record)
  try {
    await settle()
    assert.match(nodeText(imageFormField(root, 'regionCode')), /历史名称.*320612/u)
    descendants(root, 'ElInput')[0]['onUpdate:modelValue']('新名称')
    const confirm = descendants(root, 'ElButton').find(node => nodeText(node).trim() === '确认')
    await confirm.onClick()
    assert.equal(save.has('regionCode'), false)
    assert.equal(save.has('regionVersion'), false)
  } finally {
    app.unmount()
  }
})

test('取消替换候选图后，只改旧影像名称仍提交原来的横纵分辨率', async () => {
  const record = { ...imageFormRecord, resolution: null, resolution_x: 0.8, resolution_y: 1.2 }
  const requests = []
  respond = async config => {
    requests.push(config)
    return reply(config, record)
  }
  const { app, root } = mountImageForm(record)
  try {
    await settle()
    const upload = () => descendants(root, 'ElUpload')[0]
    const field = prop => descendants(root, 'ElFormItem').find(item => item.prop === prop)
    const file = new File(['unreadable header'], 'candidate.tif')
    upload()['onUpdate:fileList']([{ name: file.name, raw: file }])
    await settle()
    descendants(root, 'ElCheckbox')[0]['onUpdate:modelValue'](false)
    await settle()
    assert.equal(field('resolutionY'), undefined)
    upload()['onUpdate:fileList']([])
    await settle()
    descendants(field('imageName'), 'ElInput')[0]['onUpdate:modelValue']('修改名称')
    const confirm = descendants(root, 'ElButton').find(node => node.children.some(child => child.text?.trim() === '确认'))
    await confirm.onClick()
    assert.deepEqual(requests.map(config => [config.method, config.url]), [['get', '/images/7'], ['put', '/images/7']])
    assert.equal(requests[1].data.get('imageName'), '修改名称')
    assert.equal(requests[1].data.get('resolutionX'), '0.8')
    assert.equal(requests[1].data.get('resolutionY'), '1.2')
  } finally {
    app.unmount()
  }
})

test('编辑时选错替换文件，在原字段提示并允许重选 TIFF 后保存', async () => {
  const requests = []
  respond = async config => {
    if (config.url === '/images/7/mutation-preview') return imageMutationPreview(config)
    if (config.method !== 'get') requests.push(config)
    return reply(config, config.url === '/images/uploads'
      ? uploadStarted(config)
      : imageFormRecord)
  }
  const { app, root } = mountImageForm()
  try {
    await settle()
    const upload = () => descendants(root, 'ElUpload')[0]
    const field = () => descendants(root, 'ElFormItem').find(item => item.prop === 'imageFile')
    const confirm = label => descendants(root, 'ElButton').find(node => node.children.some(child => child.text?.trim() === label))
    for (const fileName of ['wrong.png', 'replacement.tiff']) {
      const file = { uid: 10, name: fileName, raw: new File(['image'], fileName) }
      upload()['onUpdate:fileList']([file])
      await settle()
      if (fileName === 'wrong.png') {
        assert.match(field().error, /\.tif.*\.tiff/u)
        await confirm('确认').onClick()
        assert.equal(requests.length, 0)
        assert.match(field().error, /\.tif.*\.tiff/u)
      } else {
        assert.equal(field().error, undefined)
      }
    }
    enterReplacementMetadata(root)
    await confirm('确认替换原图').onClick()
    assert.deepEqual(requests.map(config => config.url), ['/images/uploads', '/images/7'])
    assert.equal(requests[1].data.get('uploadId'), JSON.parse(requests[0].data).uploadId)
  } finally {
    app.unmount()
  }
})

test('影像保存结果不明时先查影像库，TIFF 缺坐标系时在原字段提示', async () => {
  const missingCrsMessage = '影像缺少坐标系，请补齐坐标系后重新导出 GeoTIFF 上传'
  const failures = [
    { data: { accepted: true }, status: 200 },
    'network',
    { data: { code: 409, message: '影像正在处理中', data: { error_code: 'RESOURCE_BUSY', auto_retry: false } }, status: 200 },
    { data: { code: 409, message: '影像正在处理中', data: { error_code: 'RESOURCE_BUSY', auto_retry: true } }, status: 200 },
    { data: { code: 409, message: '这次上传已用于其他操作。请先核对影像列表。', data: { actions: ['check_upload'] } }, status: 200 },
    { data: { code: 422, message: missingCrsMessage, data: { error_code: 'INVALID_FIELD', field: 'imageFile' } }, status: 200 },
  ]
  let saves = 0
  const requests = []
  respond = async config => {
    requests.push(config.method)
    if (config.url === '/images/7/mutation-preview') return imageMutationPreview(config)
    if (config.method === 'get') return reply(config, imageFormRecord)
    if (config.url === '/images/uploads') {
      return reply(config, uploadStarted(config))
    }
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
      assert.match(descendants(root, 'li')[0].children[0].text, /sample\.tif/u)
      assert.equal(descendants(root, 'ElInput')[0].modelValue, imageFormRecord.image_name)
      assert.equal(descendants(root, 'p').some(node => node.role === 'alert'), false)
      await button('确认未保存，返回表单').onClick()
      await settle()
    }
    const file = new File(['image'], 'no-crs.tif')
    descendants(root, 'ElUpload')[0]['onUpdate:fileList']([{ name: file.name, raw: file }])
    await settle()
    enterReplacementMetadata(root)
    await button('确认替换原图').onClick()
    await settle()
    assert.equal(descendants(root, 'ElFormItem').find(field => field.prop === 'imageFile').error, missingCrsMessage)
    assert.equal(descendants(root, 'ElUpload')[0]['file-list'][0].raw, file)
    assert.equal(descendants(root, 'ElInput')[0].modelValue, 'no-crs')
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
  const tableRows = Symbol('table rows')
  const ui = ['ElTable', 'ElTableColumn', 'ElPagination', 'ElInput', 'ElButton', 'ElTag', 'ElCard', 'ElDialog', 'RouterLink']
  for (const name of ui) {
    app.component(name, defineComponent({ setup: (_, { attrs, slots }) => {
      if (name === 'ElTable') provide(tableRows, () => attrs.data)
      if (name === 'ElTableColumn') {
        const currentRows = inject(tableRows)
        return () => h(name, attrs, slots.default && currentRows().map(row =>
          h('span', { key: row.id }, slots.default({ row })),
        ))
      }
      return () => h(name, attrs, name === 'ElDialog'
        ? ((attrs.modelValue ?? attrs['model-value']) ? [slots.default?.(), slots.footer?.()] : [])
        : slots.default?.())
    } }))
  }
  app.directive('loading', {})
  app.mount(root)
  return { app, root, showCached, users }
}

test('删除确认期间新增的引用会更新清单，解除后须重新确认', async () => {
  const references = [
    { kind: 'identification', business_id: 'recognition-7', task_id: 21, status: 'FAILED', history_available: false },
    { kind: 'classification_change', business_id: '32', task_id: 34, status: 'SUCCEEDED', history_available: true },
  ]
  const preview = { image_id: 7, image_version: imageFormRecord.image_version, references: [] }
  const writes = []
  let blocked = true
  respond = async config => {
    if (config.url === '/images') return reply(config, page(config.params, [imageFormRecord]))
    if (config.url === '/images/7/mutation-preview') return reply(config, preview)
    writes.push(config.params)
    assert.equal(config.url, '/images/delete/7')
    if (blocked) {
      throw new axios.AxiosError('409', axios.AxiosError.ERR_BAD_REQUEST, config, undefined, {
        config, status: 409, data: { code: 409, data: { ...preview, references, error_code: 'IMAGE_REFERENCED' } },
      })
    }
    return reply(config, { id: 7 })
  }
  const { app, root } = mount({ management: true })
  try {
    await settle()
    await findButton(root, '删除').onClick()
    await settle()
    assert.equal(writes.length, 0)
    await findButton(root, '确认删除').onClick()
    await settle()
    assert.match(nodeText(root), /任务.*历史记录/u)
    assert.match(nodeText(root), /地物识别.*失败/u)
    assert.deepEqual(descendants(root, 'RouterLink').map(link => link.to), [
      { name: 'TaskCenter', query: { task: 21 } },
      { name: 'TaskCenter', query: { task: 34 } },
      { name: 'ChangeHistory', query: { mode: 'classification', resultId: '32' } },
    ])
    assert.equal(findButton(root, '确认删除'), undefined)
    blocked = false
    findButton(root, '关闭').onClick()
    await settle()
    await findButton(root, '删除').onClick()
    await settle()
    assert.equal(writes.length, 1)
    await findButton(root, '确认删除').onClick()
    assert.deepEqual(writes, [{ image_version: preview.image_version }, { image_version: preview.image_version }])
  } finally {
    app.unmount()
  }
})

test('原图引用清单显示执行超时，同一二值成果的两个任务可分别打开且历史只列一次', async () => {
  const result = { kind: 'binary_change', business_id: 'a'.repeat(32), history_available: true }
  const references = [
    { ...result, task_id: 21, status: 'TIMEOUT' },
    { ...result, task_id: 34, status: 'SUCCEEDED' },
  ]
  respond = async config => config.url === '/images/7/mutation-preview'
    ? imageMutationPreview(config, references)
    : reply(config, page(config.params, [imageFormRecord]))
  const { app, root } = mount({ management: true })
  try {
    await settle()
    await findButton(root, '删除').onClick()
    await settle()
    assert.match(nodeText(root), /二值变化检测 · 执行超时 · 编号 21/u)
    assert.deepEqual(descendants(root, 'RouterLink').map(link => link.to), [
      { name: 'TaskCenter', query: { task: 21 } },
      { name: 'TaskCenter', query: { task: 34 } },
      { name: 'ChangeHistory', query: { mode: 'binary', resultId: `binary:${result.business_id}` } },
    ])
  } finally {
    app.unmount()
  }
})

test('管理和选图列表的分辨率按横、纵显示，兼容旧单值和未知值', async () => {
  const items = [
    { ...imageFormRecord, id: 1, resolution: null, resolution_x: 0.8, resolution_y: 1.2 },
    { ...imageFormRecord, id: 2, resolution: 10, resolution_x: 10, resolution_y: 10 },
    { ...imageFormRecord, id: 3 },
    { ...imageFormRecord, id: 4, resolution: null },
  ]
  respond = async config => reply(config, page(config.params, items))
  const { app, root } = mount({ management: true })
  try {
    await settle()
    const [selection, , management] = descendants(root, 'ElTable')
    for (const table of [selection, management]) {
      const column = descendants(table, 'ElTableColumn').find(item => item.label.startsWith('分辨率'))
      assert.deepEqual(descendants(column, 'span').map(span => span.children[0].text.trim()), [
        '0.8 × 1.2 米/像素', '10 米/像素', '5 米/像素', '未记录',
      ])
    }
  } finally {
    app.unmount()
  }
})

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
    await api.deleteImage(51, 'original-version')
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

test('数据管理有影像文件列且无边界文件列，编辑后保留筛选和分页', async () => {
  const queries = []
  respond = async config => {
    if (config.method === 'put') return reply(config, { id: 7 })
    if (config.params.pageSize === 10) queries.push(config.params)
    return reply(config, page(config.params, [imageFormRecord]))
  }
  const { app, root } = mount({ management: true })
  try {
    await settle()
    const catalog = descendants(root, 'ElTable').at(-1)
    assert.deepEqual(catalog.data, [imageFormRecord])
    const columns = descendants(catalog, 'ElTableColumn')
    assert.ok(columns.some(column => column.label === '影像文件'))
    assert.ok(columns.every(column => column.label !== '边界文件'))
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
