/* eslint vue/one-component-per-file: "off" -- Only network, map and UI adapters are replaced. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError, CanceledError } from 'axios'
import { setImmediate } from 'node:timers/promises'
import { createPinia } from 'pinia'
import { defineComponent, h, nextTick } from 'vue'
import { compileTestComponent, createTestServer } from '../support/vite.mjs'
import { renderer } from '../support/vueRenderer.mjs'

const runtime = { queries: [], submissions: [], messages: [], result: null, vectorLookup: null, vectorSubmit: null, vectorAuthorize: null }
globalThis.__identificationPage = runtime
const server = await createTestServer({
  ssr: { noExternal: ['element-plus', 'vue-router'] },
  plugins: [{
    name: 'identification-page-test', enforce: 'pre',
    resolveId(id) {
      if (id === 'element-plus' || id === 'vue-router') return `\0identification-test:${id}`
    },
    load(id) {
      if (id === '\0identification-test:element-plus') return `export const ElMessage = {
        error(message) { globalThis.__identificationPage.messages.push(message) },
        warning(message) { globalThis.__identificationPage.messages.push(message) }
      }`
      if (id === '\0identification-test:vue-router') return `export const useRouter = () => ({
        push() {}, async replace(to) { globalThis.__identificationPage.replacements.push(to) },
      });
        export const useRoute = () => globalThis.__identificationPage.route`
      if (id.endsWith('/utils/http/request.ts')) return `export default {
        get: (url, config) => url === '/exports/vector'
          ? globalThis.__identificationPage.vectorLookup(config.params)
          : globalThis.__identificationPage.get(url, config),
        post: async (url, data, config) => {
          const runtime = globalThis.__identificationPage;
          if (url === '/exports/vector') return runtime.vectorSubmit(data);
          if (/^\\/exports\\/\\d+\\/download$/.test(url)) return runtime.vectorAuthorize(Number(url.split('/')[2]), config);
          const result = await runtime.post(url, data);
          return data.request_id === undefined ? result : globalThis.__identificationPage.numberedReceipt(data.request_id, result);
        },
      }`
      if (id.endsWith('/BaseOlMap.vue')) return `import { defineComponent, h, onMounted } from 'vue';
        export default defineComponent({ emits: ['ready'], setup(_, { emit }) {
          onMounted(() => emit('ready', { addLayer() {}, removeLayer() {},
            getView: () => ({ fit() {}, cancelAnimations() {}, getProjection: () => 'EPSG:3857' }),
          }));
          return () => h('map-adapter')
        } })`
      if (id.endsWith('.vue')) return compileTestComponent(id, 'identification-page-test')
    },
  }],
})
const { default: Page } = await server.ssrLoadModule('/src/views/identification/detection/index.vue')
const { useImageCatalogStore } = await server.ssrLoadModule('/src/stores/imageCatalog.ts')
const { useUsersStore } = await server.ssrLoadModule('/src/stores/users.ts')
const { markRequestErrorNotified } = await server.ssrLoadModule('/src/utils/http/apiError.ts')
const sourceImage = {
  id: 1, image_name: '测试影像', bbox: [100, 30, 102, 31], wms_url: null, layer_name: null, content_version: 'd'.repeat(32),
}
const availableModel = {
  id: 10, model_name: '新登记的地物模型', model_type: 'land-cover', description: null,
  tags: [], production_version_id: 20, availability: 'AVAILABLE', business_capabilities: ['land-cover'], updated_at: '2026-10-26',
  version: { id: 20, version: '1.0', status: 'AVAILABLE', framework: 'Any framework', input_description: 'RGB',
    input_bands: [1, 2, 3], resource_requirements: { cpu_cores: 2, memory_mb: 4096, gpu_count: 1 } },
}
function nodes(node) { return [node, ...(node.children || []).flatMap(nodes)] }
function textOf(node) { return (node.text || '') + (node.children || []).map(textOf).join('') }
async function flush() { await setImmediate(); await nextTick() }
function button(root, label) { return nodes(root).find(node => node.tag === 'el-button' && textOf(node).trim() === label) }
function identifyButton(root) { return button(root, '地物识别') }
function selectFor(root, placeholder) { return nodes(root).find(node => node.tag === 'el-select' && node.placeholder === placeholder) }

function clearSelect(select) {
  const empty = select['value-on-clear']
  select['onUpdate:modelValue']?.(empty)
  select.onChange?.(empty)
  select.onClear?.()
}

runtime.numberedReceipt = (requestId, result) => ({
  request_id: requestId, task_id: 20, attempt_no: 1, current_attempt_no: 1,
  latest_request_id: requestId, latest_result_id: result.result_id,
  source_image_id: null, source_model_id: null, image_content_version: null,
  image_content_sha256: 'a'.repeat(64), updated_at: '2026-12-30T01:23:45Z',
  ...result,
})

async function mount(models = [availableModel], original = null, image = sourceImage, userId = original === null ? null : 1,
  query = original === null ? {} : { task: '1' }) {
  runtime.queries = []; runtime.submissions = []; runtime.messages = []
  runtime.replacements = []
  runtime.vectorLookup = () => null
  runtime.vectorSubmit = () => assert.fail('不应提交矢量导出')
  runtime.vectorAuthorize = () => assert.fail('不应领取矢量')
  runtime.route = { name: 'Identification', query }
  runtime.render = async () => new Blob(['png'])
  runtime.get = async (url, config) => {
    if (url === '/models/list') {
      runtime.queries.push(config.params)
      return { items: models, total: models.length, page: 1, pageSize: 100, can_manage: false }
    }
    if (url === '/images') {
      return { items: [image], total: 1, page: 1, pageSize: 100, totalPages: 1 }
    }
    if (original !== null) {
      if (url === '/tasks/1') return original.task
      if (url === '/images/1') return sourceImage
      if (url === '/identification-results/legacy-result') return original.result
    }
    if (url.endsWith('/render')) return runtime.render()
    if (url.startsWith('/identification-results/requests/')) {
      const requestId = url.split('/').at(-1)
      return runtime.numberedReceipt(requestId, await runtime.result(url))
    }
    if (url.startsWith('/identification-results/')) return runtime.result(url)
    throw new Error(`Unexpected GET ${url}`)
  }
  runtime.post = async (url, data) => {
    assert.equal(url, '/identification-results')
    runtime.submissions.push(data)
    return { result_id: 'queued-result', status: 'PROCESSING' }
  }
  const root = { children: [] }
  const app = renderer.createApp(Page)
  const pinia = createPinia()
  app.use(pinia)
  if (userId !== null) {
    useUsersStore(pinia).startSession({ token: 'token', userInfo: { id: userId, username: '测试用户', telNum: '13800000000' } }, 0)
  }
  app.component('RouterLink', defineComponent({ setup(_, { attrs, slots }) {
    return () => h('router-link-adapter', attrs, slots.default())
  } }))
  for (const name of ['el-card', 'el-button', 'el-select', 'el-option', 'el-checkbox', 'el-checkbox-group', 'el-slider', 'el-dialog']) {
    app.component(name, defineComponent({ setup(_, { attrs, slots }) {
      return () => h(name, attrs, [slots.header ? slots.header() : [], slots.default ? slots.default() : [], slots.footer ? slots.footer() : []])
    } }))
  }
  app.mount(root)
  await flush()
  return {
    app, root, pinia,
    async select() {
      const selects = nodes(root).filter(node => node.tag === 'el-select')
      selects[0].onChange(1); selects[1].onChange(10)
      await flush()
    },
  }
}
test.after(async () => { await server.close(); delete globalThis.__identificationPage })

function mockTabStorage() {
  const originalStorage = globalThis.sessionStorage
  const values = new Map()
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: key => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, value),
      removeItem: key => values.delete(key),
    },
  })
  return () => Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: originalStorage })
}

test('选中目录缺版本影像时先核对详情，识别提交仍使用当时确认的版本', async () => {
  const candidate = { ...sourceImage, content_version: null, img_path: 'selected.tif' }
  const { app, root } = await mount([availableModel], null, candidate)
  const lookup = runtime.get
  const details = Promise.withResolvers()
  let detailRequests = 0
  runtime.get = (url, config) => {
    if (url !== '/images/1') return lookup(url, config)
    detailRequests += 1
    return details.promise
  }
  try {
    selectFor(root, '请选择影像').onChange(1)
    selectFor(root, '请选择模型').onChange(10)
    await flush()
    assert.equal(identifyButton(root).disabled, true)
    assert.match(textOf(root), /正在核对所选影像/u)
    assert.equal(detailRequests, 1)
    details.resolve({ ...candidate, content_version: 'a'.repeat(32) })
    await flush()
    assert.equal(identifyButton(root).disabled, false)
    identifyButton(root).onClick()
    await flush()
    assert.equal(detailRequests, 1)
    assert.equal(runtime.submissions[0].image_content_version, 'a'.repeat(32))
  } finally {
    details.resolve(candidate)
    app.unmount()
  }
})

test('单期识别收到本次回执即显示真实进度和本人任务编号，未确认时提示保留本页', async () => {
  const { app, root, select } = await mount([availableModel], null, sourceImage, 41)
  const received = Promise.withResolvers()
  const latest = Promise.withResolvers()
  runtime.post = () => received.promise
  runtime.result = () => latest.promise
  const receipt = () => nodes(root).find(node => node['aria-label'] === '已受理任务')
  try {
    await select()
    identifyButton(root).onClick()
    await flush()
    assert.ok(!receipt(), '未收到回执时不显示已受理')
    assert.match(textOf(root), /正在提交识别任务.*请暂时保留本页和原选择/)

    received.resolve({ result_id: 'queued-result', task_id: 42, status: 'PROCESSING', task_status: 'QUEUED' })
    await flush()
    assert.match(textOf(root), /正在排队，轮到后会自动开始/)
    assert.match(textOf(receipt()), /可以离开本页.*任务编号 42/)
    assert.deepEqual(nodes(receipt()).find(node => node.tag === 'router-link-adapter').to,
      { name: 'TaskCenter', query: { task: 42 } })

    latest.resolve({ result_id: 'queued-result', task_id: 42, status: 'SUCCEEDED' })
    await flush()
    assert.ok(!receipt(), '完成后不显示等待进度')
    assert.match(textOf(root), /任务编号 42/)
    assert.doesNotMatch(textOf(root), /可以离开本页/)
  } finally { app.unmount() }
})

test('单期识别开始核对后仍接受原提交回执，并沿用已经发出的同号查询', async t => {
  await lateIdentificationReceipt(t)
})

test('单期识别收到回执后，旧查询未找到原提交时仍可自动看到结果', async t => {
  await lateIdentificationReceipt(t, 'unknown')
})

test('单期识别已显示执行时，较旧的排队查询不会覆盖进度', async t => {
  await lateIdentificationReceipt(t, 'queued')
})

test('单期识别已受理时，同一更新时间的旧查询不会覆盖排队位置', async t => {
  await lateIdentificationReceipt(t, 'queue-position')
})

async function lateIdentificationReceipt(t, priorRead) {
  const { app, root, select } = await mount([availableModel], null, sourceImage, 41)
  t.after(() => app.unmount())
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const received = Promise.withResolvers()
  const latest = Promise.withResolvers()
  const next = Promise.withResolvers()
  const lookups = []
  const result = { result_id: 'queued-result', task_id: 42 }
  const complete = { ...result, status: 'SUCCEEDED', updated_at: '2026-12-30T01:23:47Z' }
  const post = runtime.post
  runtime.post = async (...args) => {
    await post(...args)
    return received.promise
  }
  runtime.result = url => {
    lookups.push(url)
    return lookups.length === 1 ? latest.promise : next.promise
  }

  await select()
  identifyButton(root).onClick()
  await flush()
  t.mock.timers.tick(4000)
  await flush()
  const { request_id: requestId } = runtime.submissions[0]
  const lookup = `/identification-results/requests/${requestId}`
  assert.deepEqual(lookups, [lookup])
  assert.match(textOf(root), /正在确认原提交是否已受理/)

  const receipt = { ...result, status: 'PROCESSING', task_status: priorRead === 'queued' ? 'RUNNING' : 'QUEUED',
    updated_at: '2026-12-30T01:23:46Z' }
  if (priorRead === 'queue-position') receipt.queue_position = 2
  received.resolve(receipt)
  await flush()
  assert.match(textOf(root), priorRead === 'queued' ? /正在识别/ : /正在排队，轮到后会自动开始/)
  const link = nodes(root).find(node => node.tag === 'router-link-adapter' && textOf(node).includes('任务编号 42'))
  assert.deepEqual(link?.to, { name: 'TaskCenter', query: { task: 42 } })
  assert.deepEqual(lookups, [lookup])

  if (priorRead === 'unknown') {
    latest.reject(new AxiosError('尚未查到这次提交，请继续核对', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 404, data: { code: 404, data: { request_id: requestId, error_code: 'IDENTIFICATION_REQUEST_UNKNOWN' } },
    }))
  } else if (priorRead === 'queued') {
    latest.resolve({ ...result, status: 'PROCESSING', task_status: 'QUEUED', updated_at: '2026-12-30T01:23:45Z' })
    await flush()
    assert.match(textOf(root), /正在识别/)
    assert.doesNotMatch(textOf(root), /正在排队/)
  } else if (priorRead === 'queue-position') {
    latest.resolve({ ...receipt, queue_position: 3 })
    await flush()
    assert.match(textOf(root), /排队第 2 位/)
    assert.doesNotMatch(textOf(root), /排队第 3 位/)
  } else latest.resolve(complete)
  next.resolve(complete)
  await flush()
  assert.ok(button(root, '清除结果'))
  assert.equal(runtime.submissions.length, 1)
  assert.deepEqual(lookups, priorRead === undefined ? [lookup] : [lookup, lookup])
}

test('提交回执未到时刷新，按本标签页保存的编号查询，换账号不恢复', async () => {
  const restoreStorage = mockTabStorage()
  const image = { ...sourceImage, content_version: 'c'.repeat(32) }
  const pages = []
  const lookups = []
  const submissions = []
  runtime.result = async url => {
    lookups.push(url)
    return {
      result_id: 'original-result', status: 'SUCCEEDED',
      request_id: submissions[0].request_id,
      source_image_id: image.id, source_model_id: availableModel.id,
      image_content_version: image.content_version,
    }
  }
  try {
    const before = await mount([availableModel], null, image, 41)
    pages.push(before.app)
    runtime.post = async (url, data) => {
      assert.equal(url, '/identification-results')
      submissions.push(data)
      return new Promise(() => {})
    }
    await before.select()
    identifyButton(before.root).onClick()
    await flush()
    assert.match(submissions[0].request_id, /^[a-f0-9-]{36}$/)
    assert.equal(submissions[0].image_content_version, image.content_version)
    assert.equal(submissions[0].selected_model_version_id, 20)
    pages.pop().unmount()

    const other = await mount([availableModel], null, image, 42)
    pages.push(other.app)
    assert.equal(selectFor(other.root, '请选择影像')['model-value'], null)
    assert.deepEqual(lookups, [])
    pages.pop().unmount()

    const restored = await mount([availableModel], null, image, 41)
    pages.push(restored.app)
    assert.equal(lookups[0], `/identification-results/requests/${submissions[0].request_id}`)
    assert.equal(selectFor(restored.root, '请选择影像')['model-value'], 1)
    assert.ok(button(restored.root, '清除结果'))
    assert.deepEqual(runtime.submissions, [])
  } finally {
    pages.forEach(app => app.unmount())
    restoreStorage()
  }
})

test('旧识别任务通过历史打开保存结果，同号系统模型保持未选中', async () => {
  const resultId = 'legacy-result'
  const original = {
    task: {
      id: 1, kind: 'identification', status: 'SUCCEEDED', phase: 'SUCCEEDED', title: '测试影像',
      created_at: '2026-10-01T08:00:00Z', updated_at: '2026-10-01T08:00:00Z', revision: 1,
      periods: null, queue_position: null, wait_reason: null, failure_reason: null,
      retry_unavailable_reason: null, legacy_unverified: true, attempts: [],
      target: { kind: 'identification', id: resultId, image_id: 1, model_id: null, model_name: '旧个人模型' },
    },
    result: {
      result_id: resultId, status: 'SUCCEEDED', source_image_id: 1, source_model_id: null,
      image_content_sha256: 'a'.repeat(64),
      source: { image: { id: 1 }, model: { id: availableModel.id, name: '旧个人模型' } },
    },
  }
  const { app, root } = await mount([availableModel], original)
  try {
    const saved = nodes(root).find(node => node.tag === 'router-link-adapter' && textOf(node).trim() === '查看已保存结果')
    assert.deepEqual(saved?.to, { name: 'IdentificationHistory', query: { resultId } })
    assert.equal(selectFor(root, '请选择模型')['model-value'], null)
    assert.equal(identifyButton(root).disabled, true)
    assert.deepEqual(runtime.submissions, [])
  } finally { app.unmount() }
})

function failedOriginal() {
  const resultId = 'legacy-result'
  const oldModel = { id: 10, name: '地物模型', version_id: 19, version: '0.9', status: 'RETAINED' }
  const currentModel = { ...oldModel, version_id: 20, version: '1.0', status: 'CURRENT' }
  return {
    task: {
      id: 1, kind: 'identification', status: 'FAILED', phase: 'FAILED', title: '测试影像',
      created_at: '2026-10-01T08:00:00Z', updated_at: '2026-10-01T08:00:00Z', revision: 1,
      periods: null, queue_position: null, wait_reason: null, failure_reason: '影像识别失败。',
      retry_unavailable_reason: null, legacy_unverified: false, attempts: [],
      target: { kind: 'identification', id: resultId, image_id: 1, model_id: 10, model: oldModel, current_model: currentModel },
    },
    result: {
      result_id: resultId, status: 'FAILED', source_image_id: 1, source_model_id: 10,
      task_id: 1, attempt_no: 2, image_content_sha256: 'a'.repeat(64), image_content_version: 'b'.repeat(32),
      model: oldModel, current_model: currentModel, retryable: true,
      failure_detail: '影像识别失败。',
    },
  }
}

test('失败的原版识别可重试原任务或使用当前版本明确新建', async () => {
  const original = failedOriginal()
  const resultId = original.result.result_id
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  for (const action of ['重试原任务', '使用当前版本 1.0 新建识别']) {
    const context = await mount([availableModel], original)
    try {
      const submissions = []
      const accepted = { result_id: 'queued-result', status: 'SUCCEEDED', task_id: action === '重试原任务' ? 1 : 20 }
      runtime.result = async () => accepted
      runtime.post = async (url, data) => {
        submissions.push({ url, data })
        return accepted
      }
      assert.match(textOf(context.root), /影像识别失败/)
      assert.match(textOf(context.root), /0\.9.*非当前版本/)
      assert.equal(runtime.submissions.length, 0)
      const submit = button(context.root, action)
      assert.equal(submit?.disabled, false)
      submit.onClick()
      await flush()
      assert.equal(submissions.length, 1)
      const [{ url, data }] = submissions
      assert.match(data.request_id, /^[a-f0-9-]{36}$/)
      if (action === '重试原任务') {
        assert.equal(url, `/identification-results/${resultId}/retry`)
        assert.equal(data.task_id, 1)
        assert.equal(data.attempt_no, 2)
      } else {
        assert.equal(url, '/identification-results')
        assert.equal(data.selected_model_version_id, 20)
        assert.equal(data.image_content_version, 'b'.repeat(32))
      }
    } finally { context.app.unmount() }
  }
})

test('从原任务页重试后立即刷新，先核对本次重试再恢复原页', async () => {
  const restoreStorage = mockTabStorage()
  const original = failedOriginal()
  const requested = []
  const pages = []
  let retryRequest
  runtime.result = async url => {
    requested.push(url)
    return {
      result_id: 'latest-attempt', status: 'SUCCEEDED', task_id: 1,
      request_id: retryRequest, image_content_version: original.result.image_content_version,
    }
  }
  try {
    const before = await mount([availableModel], original)
    pages.push(before.app)
    runtime.post = async (url, payload) => {
      assert.equal(url, '/identification-results/legacy-result/retry')
      retryRequest = payload.request_id
      return new Promise(() => {})
    }
    button(before.root, '重试原任务').onClick()
    await flush()
    pages.pop().unmount()
    const after = await mount([availableModel], original)
    pages.push(after.app)
    assert.deepEqual(requested, [`/identification-results/requests/${retryRequest}`])
    assert.ok(button(after.root, '清除结果'))
    assert.deepEqual(runtime.submissions, [])
  } finally {
    pages.forEach(app => app.unmount())
    restoreStorage()
  }
})

test('从失败任务新建受理后转到新任务，再打开旧任务仍看到原失败', async () => {
  const restoreStorage = mockTabStorage()
  const original = failedOriginal()
  const pages = []
  runtime.result = async () => ({ result_id: 'new-result', task_id: 2, status: 'SUCCEEDED' })
  try {
    const before = await mount([availableModel], original)
    pages.push(before.app)
    runtime.post = async () => ({ result_id: 'new-result', task_id: 2, status: 'SUCCEEDED' })
    button(before.root, '使用当前版本 1.0 新建识别').onClick()
    await flush()
    assert.deepEqual(runtime.replacements, [{ name: 'Identification', query: { task: 2 } }])
    pages.pop().unmount()
    const old = await mount([availableModel], original)
    pages.push(old.app)
    assert.match(textOf(old.root), /影像识别失败/)
    assert.ok(button(old.root, '重试原任务'))
    assert.deepEqual(runtime.submissions, [])
  } finally {
    pages.forEach(app => app.unmount())
    restoreStorage()
  }
})

test('失败任务使用当前版本新建，回执未到与刷新期间只显示新选择', async () => {
  const restoreStorage = mockTabStorage()
  const original = failedOriginal()
  const pages = []
  runtime.result = () => new Promise(() => {})
  try {
    const before = await mount([availableModel], original)
    pages.push(before.app)
    assert.match(textOf(before.root), /影像识别失败/)
    runtime.post = () => new Promise(() => {})
    button(before.root, '使用当前版本 1.0 新建识别').onClick()
    await flush()
    assert.match(textOf(before.root), /选择时版本 1\.0/)
    assert.doesNotMatch(textOf(before.root), /0\.9|影像识别失败/)
    for (const placeholder of ['请选择影像', '请选择模型']) {
      const select = selectFor(before.root, placeholder)
      assert.equal(select.disabled, true)
      clearSelect(select)
      assert.notEqual(selectFor(before.root, placeholder)['model-value'], null)
    }
    assert.match(textOf(before.root), /请暂时保留本页和原选择/)
    pages.pop().unmount()
    const after = await mount([availableModel], original)
    pages.push(after.app)
    assert.match(textOf(after.root), /选择时版本 1\.0.*确认原提交/)
    assert.doesNotMatch(textOf(after.root), /0\.9|影像识别失败/)
    assert.equal(selectFor(after.root, '请选择影像').disabled, true)
    assert.equal(selectFor(after.root, '请选择模型').disabled, true)
    assert.deepEqual(runtime.submissions, [])
  } finally {
    pages.forEach(app => app.unmount())
    restoreStorage()
  }
})

test('写回执缺状态时只读核对，确认原图版本失效后可重新选择', async () => {
  const { app, root, select } = await mount()
  const lookups = []
  let requestId
  let blocked = true
  runtime.post = async (_, payload) => {
    requestId = payload.request_id
    return { result_id: 'malformed-receipt' }
  }
  runtime.result = async url => {
    lookups.push(url)
    if (blocked) throw new AxiosError('暂时不可查询', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 403, data: { code: 403, message: '当前暂时查不到这次提交。' },
    })
    throw new AxiosError('原图已更新', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 409,
      data: { code: 409, message: '原图已更新，请重新选择影像。', data: {
        error_code: 'INPUT_CONTENT_CHANGED', request_id: requestId, resubmission_allowed: false,
      } },
    })
  }
  try {
    await select()
    identifyButton(root).onClick()
    await flush()
    assert.deepEqual(lookups, [`/identification-results/requests/${requestId}`])
    assert.equal(selectFor(root, '请选择影像').disabled, true)
    assert.equal(selectFor(root, '请选择模型').disabled, true)
    blocked = false
    button(root, '继续查询').onClick()
    await flush()
    assert.deepEqual(lookups, Array(2).fill(`/identification-results/requests/${requestId}`))
    assert.match(textOf(root), /原图已更新，请重新选择影像/)
    assert.equal(selectFor(root, '请选择影像').disabled, false)
    assert.equal(selectFor(root, '请选择模型').disabled, false)
  } finally { app.unmount() }
})

test('从无任务编号的历史成果换影像提交，后续打开历史仍取回自己的成果', async () => {
  const restoreStorage = mockTabStorage()
  const original = failedOriginal()
  Object.assign(original.result, { task_id: null, attempt_no: null, status: 'SUCCEEDED', failure_detail: null })
  const query = { resultId: original.result.result_id }
  const newImage = { ...sourceImage, id: 2, image_name: '另一张影像', content_version: 'c'.repeat(32) }
  const newResult = { result_id: 'new-result', task_id: 2, status: 'SUCCEEDED', source_image_id: 2 }
  const requested = []
  const pages = []
  runtime.result = async url => {
    requested.push(url)
    return newResult
  }
  try {
    const before = await mount([availableModel], original, newImage, 1, query)
    pages.push(before.app)
    assert.ok(button(before.root, '清除结果'))
    runtime.post = async () => newResult
    button(before.root, '清除结果').onClick()
    selectFor(before.root, '请选择影像').onChange(2)
    await flush()
    identifyButton(before.root).onClick()
    await flush()
    assert.deepEqual(runtime.replacements, [{ name: 'Identification', query: { task: 2 } }])
    const readsAfterAcceptance = [...requested]
    pages.pop().unmount()
    const fromHistory = await mount([availableModel], original, newImage, 1, query)
    pages.push(fromHistory.app)
    assert.deepEqual(requested, readsAfterAcceptance)
    assert.ok(button(fromHistory.root, '清除结果'))
    assert.equal(selectFor(fromHistory.root, '请选择影像')['model-value'], sourceImage.id)
  } finally {
    pages.forEach(app => app.unmount())
    restoreStorage()
  }
})

test('发布中的原图可在识别页提交，地图失败原因和已完成成果同时保留', async t => {
  const pending = { ...sourceImage, content_version: 'c'.repeat(32), map_status: 'publishing', map_error: null }
  const { app, root, select } = await mount([availableModel], null, pending, 1)
  t.after(() => app.unmount())
  const details = Promise.withResolvers()
  const get = runtime.get
  runtime.get = (url, config) => url === '/images/1' ? details.promise : get(url, config)
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  await select()
  assert.match(textOf(root), /原图已保存，图层加载中/u)
  assert.equal(identifyButton(root).disabled, false)
  identifyButton(root).onClick()
  await flush()
  assert.equal(runtime.submissions.length, 1)
  assert.equal(runtime.submissions[0].image_content_version, pending.content_version)
  assert.ok(button(root, '清除结果'))
  details.resolve({ ...pending, map_status: 'failed', map_error: '地图服务暂不可用。' })
  await flush()
  assert.match(textOf(root), /地图服务暂不可用.*原图仍可用于识别/u)
  assert.doesNotMatch(textOf(root), /图层加载中/u)
  assert.ok(button(root, '清除结果'))
  assert.equal(selectFor(root, '请选择影像')['model-value'], pending.id)
  assert.equal(runtime.submissions.length, 1)
})

test('识别页刷新候选影像，保留已完成的结果且阻止再提交已删除影像', async () => {
  const { app, root, pinia, select } = await mount()
  const catalog = useImageCatalogStore(pinia)
  const get = runtime.get
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  let items = [{ ...sourceImage, image_name: '修改后的影像' }]
  runtime.get = async (url, config) => {
    if (url === '/images') {
      return { items, total: items.length, page: 1, pageSize: 100, totalPages: 1 }
    }
    return get(url, config)
  }
  try {
    await select()
    identifyButton(root).onClick()
    await flush()
    assert.ok(button(root, '清除结果'))
    catalog.notify(1, 'updated')
    await flush()
    let imageSelector = selectFor(root, '请选择影像')
    assert.equal(imageSelector['model-value'], 1)
    const options = nodes(imageSelector).filter(node => node.tag === 'el-option')
    assert.deepEqual(options.map(node => node.label), ['修改后的影像'])

    items = []
    catalog.notify(1, 'deleted')
    await flush()
    imageSelector = selectFor(root, '请选择影像')
    assert.equal(imageSelector['model-value'], null)
    assert.equal(selectFor(root, '请选择模型')['model-value'], 10)
    assert.equal(identifyButton(root).disabled, true)
    assert.ok(button(root, '清除结果'))
  } finally { app.unmount() }
})

test('旧影像首次核实后仅改名，识别页保留原选择和已办成果', async () => {
  const old = { ...sourceImage, content_version: null }
  const { app, root, pinia, select } = await mount([availableModel], null, old)
  const catalog = useImageCatalogStore(pinia)
  const get = runtime.get
  const verified = { ...old, content_version: 'a'.repeat(32) }
  runtime.get = (url, config) => url === '/images/1' ? verified : get(url, config)
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  try {
    await select()
    identifyButton(root).onClick()
    await flush()
    assert.ok(button(root, '清除结果'))

    const renamed = { ...verified, image_name: '核实后的影像' }
    runtime.get = async (url, config) => url === '/images'
      ? { items: [renamed], total: 1, page: 1, pageSize: 100, totalPages: 1 }
      : get(url, config)
    catalog.notify(old.id, 'updated')
    await flush()
    assert.equal(selectFor(root, '请选择影像')['model-value'], old.id)
    assert.ok(button(root, '清除结果'))
    assert.deepEqual(runtime.messages, [])
  } finally { app.unmount() }
})

test('目录更新后的列表未返回时不能选择旧影像或提交识别', async () => {
  const { app, root, pinia } = await mount()
  const catalog = useImageCatalogStore(pinia)
  const pending = Promise.withResolvers()
  const get = runtime.get
  runtime.get = (url, config) => url === '/images' ? pending.promise : get(url, config)
  try {
    selectFor(root, '请选择模型').onChange(10)
    catalog.notify(sourceImage.id, 'updated')
    await flush()

    const selector = selectFor(root, '请选择影像')
    assert.equal(selector.disabled, true)
    selector.onChange(sourceImage.id)
    await flush()
    assert.equal(selectFor(root, '请选择影像')['model-value'], null)
    assert.equal(identifyButton(root).disabled, true)

    const updated = { ...sourceImage, image_name: '新影像详情', bbox: [110, 20, 111, 21] }
    pending.resolve({ items: [updated], total: 1, page: 1, pageSize: 100, totalPages: 1 })
    await flush()
    const refreshed = selectFor(root, '请选择影像')
    assert.equal(refreshed.disabled, false)
    const options = nodes(refreshed).filter(node => node.tag === 'el-option')
    assert.deepEqual(options.map(node => node.label), [updated.image_name])
    refreshed.onChange(updated.id)
    await flush()
    assert.equal(identifyButton(root).disabled, false)
  } finally { app.unmount() }
})

test('地物识别页请求可调用生产模型目录，隐藏变化检测和不可调用模型', async () => {
  const context = await mount([
    availableModel,
    { ...availableModel, id: 11, model_name: '变化模型', model_type: 'change-detection', business_capabilities: ['land-cover'] },
    { ...availableModel, id: 12, model_name: '尚无生产版本的模型', production_version_id: null, version: null, business_capabilities: [] },
  ])
  try {
    assert.deepEqual(runtime.queries, [{ page: 1, pageSize: 100, modelType: 'land-cover', business: 'land-cover' }])
    const modelSelect = nodes(context.root).find(node => node.tag === 'el-select' && node.placeholder === '请选择模型')
    const options = nodes(modelSelect).filter(node => node.tag === 'el-option')
    assert.deepEqual(options.map(node => [node.label, node.value]), [['新登记的地物模型 · 1.0', 10]])
    assert.equal(identifyButton(context.root).disabled, true)
    await context.select()
    assert.equal(identifyButton(context.root).disabled, false)
  } finally { context.app.unmount() }
})

test('十个 land-cover 模型通过 Worker 后可同时出现在模型选择器', async () => {
  const names = [
    'DA-DLV3+', 'U-Net', 'UNetFormer', 'TransUNet', 'AFENet', 'DeepKANSeg',
    'WSSNet_Tiny', 'EMCAD', 'SelfReg-UNet', 'EfficientViM',
  ]
  const models = names.map((model_name, index) => ({
    ...availableModel, id: 20 + index, model_name,
    production_version_id: 40 + index,
    version: { ...availableModel.version, id: 40 + index, version: `1.${index}` },
  }))
  const context = await mount(models)
  try {
    const modelSelect = nodes(context.root).find(node => node.tag === 'el-select' && node.placeholder === '请选择模型')
    assert.deepEqual(
      nodes(modelSelect).filter(node => node.tag === 'el-option').map(node => node.label),
      names.map((name, index) => `${name} · 1.${index}`),
    )
  } finally { context.app.unmount() }
})

test('识别成功后可清空模型并重选，真正不在目录的模型仍有提示', async () => {
  const { app, root, select } = await mount([availableModel, { ...availableModel, id: 11, model_name: '第二个模型' }])
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  try {
    await select()
    identifyButton(root).onClick()
    await flush()
    assert.ok(button(root, '清除结果'))

    clearSelect(selectFor(root, '请选择模型'))
    await flush()
    assert.deepEqual(runtime.messages, [])
    assert.equal(selectFor(root, '请选择模型')['model-value'], null)
    assert.equal(selectFor(root, '请选择影像')['model-value'], 1)
    assert.equal(identifyButton(root).disabled, true)
    assert.equal(identifyButton(root).loading, false)
    assert.equal(button(root, '清除结果'), undefined)
    assert.ok(button(root, '识别历史'))

    selectFor(root, '请选择模型').onChange(999)
    await flush()
    assert.deepEqual(runtime.messages, ['列表里已找不到这个模型，请重新选择。'])
    assert.equal(identifyButton(root).disabled, true)

    selectFor(root, '请选择模型').onChange(11)
    await flush()
    assert.equal(identifyButton(root).disabled, false)
    identifyButton(root).onClick()
    await flush()
    assert.deepEqual(runtime.submissions.map(({ image_id, model_id }) => ({ image_id, model_id })),
      [{ image_id: 1, model_id: 10 }, { image_id: 1, model_id: 11 }])
    assert.ok(button(root, '清除结果'))

    runtime.messages.length = 0
    clearSelect(selectFor(root, '请选择影像'))
    await flush()
    assert.equal(selectFor(root, '请选择影像')['model-value'], null)
    assert.equal(selectFor(root, '请选择模型')['model-value'], 11)
    assert.equal(identifyButton(root).disabled, true)
    assert.equal(button(root, '清除结果'), undefined)
    assert.deepEqual(runtime.messages, [])
  } finally { app.unmount() }
})

test('渲染中清空模型会停止加载，重新选择后旧结果也不会回写', async () => {
  const { app, root, select } = await mount([availableModel, { ...availableModel, id: 11, model_name: '第二个模型' }])
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  let finishOldRender
  runtime.render = () => new Promise(resolve => { finishOldRender = resolve })
  try {
    await select()
    identifyButton(root).onClick()
    await flush()
    assert.equal(identifyButton(root).loading, true)
    assert.match(textOf(root), /正在加载结果/)

    clearSelect(selectFor(root, '请选择模型'))
    await flush()
    assert.deepEqual(runtime.messages, [])
    assert.equal(identifyButton(root).disabled, true)
    assert.equal(identifyButton(root).loading, false)
    assert.equal(nodes(root).some(node => node.role === 'status'), false)

    selectFor(root, '请选择模型').onChange(11)
    await flush()
    finishOldRender(new Blob(['obsolete']))
    await flush()
    assert.equal(selectFor(root, '请选择模型')['model-value'], 11)
    assert.equal(identifyButton(root).disabled, false)
    assert.equal(button(root, '清除结果'), undefined)
    assert.deepEqual(runtime.messages, [])
  } finally { app.unmount() }
})

test('排队时提示会自动开始，期间禁止重复提交', async () => {
  const context = await mount()
  runtime.result = async () => ({ result_id: 'queued-result', status: 'PROCESSING', task_status: 'QUEUED' })
  try {
    await context.select()
    identifyButton(context.root).onClick()
    await flush()
    assert.ok(textOf(context.root).includes('正在排队，轮到后会自动开始'))
    assert.equal(identifyButton(context.root).loading, true)
    assert.equal(identifyButton(context.root).disabled, true)
    assert.deepEqual(runtime.submissions.map(({ image_id, model_id }) => ({ image_id, model_id })), [{ image_id: 1, model_id: 10 }])
  } finally { context.app.unmount() }
})

test('识别页显示服务等待原因，恢复后继续原任务', async t => {
  const context = await mount()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const post = runtime.post
  runtime.post = async (...args) => ({
    ...await post(...args), task_status: 'QUEUED', wait_reason: 'WORKER_OFFLINE',
  })
  const steps = [
    ['QUEUED', 'QUEUED', /正在排队，轮到后会自动开始/],
    ['QUEUED', 'WORKER_OFFLINE', /推理服务尚未启动/],
    ['RUNNING', 'WORKER_UNRESPONSIVE', /推理服务暂时无响应/],
    ['RUNNING', 'VERIFYING', /正在核对原任务状态/],
    ['RUNNING', null, /正在识别/],
  ]
  let current = 0
  const snapshot = () => {
    const [task_status, wait_reason] = steps[current]
    return { result_id: 'queued-result', status: 'PROCESSING', task_status, wait_reason }
  }
  let finishFirstQuery
  runtime.result = () => new Promise(resolve => { finishFirstQuery = resolve })
  try {
    await context.select()
    identifyButton(context.root).onClick()
    await flush()
    assert.match(textOf(context.root), /推理服务尚未启动/)
    assert.equal(identifyButton(context.root).disabled, true)

    runtime.result = async () => snapshot()
    finishFirstQuery(snapshot())
    for (const [, , expected] of steps) {
      await flush()
      assert.match(textOf(context.root), expected)
      assert.equal(identifyButton(context.root).disabled, true)
      current += 1
      if (current < steps.length) t.mock.timers.tick(1000)
    }
    runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
    t.mock.timers.tick(1000)
    await flush()
    assert.ok(button(context.root, '清除结果'))
    assert.deepEqual(runtime.submissions.map(({ image_id, model_id }) => ({ image_id, model_id })), [{ image_id: 1, model_id: 10 }])
  } finally { context.app.unmount() }
})

test('推理失败后显示后端原因、停止加载，并可使用同一逻辑模型重新提交', async () => {
  const context = await mount()
  runtime.result = async () => ({
    result_id: 'queued-result', status: 'FAILED', task_status: 'TIMEOUT', failure_detail: '推理任务超过时间限制',
    current_model: { id: 10, name: availableModel.model_name, version_id: 20, version: '1.0', status: 'CURRENT' },
  })
  try {
    await context.select()
    identifyButton(context.root).onClick()
    await flush()
    assert.deepEqual(runtime.messages, [])
    const create = button(context.root, '使用当前版本 1.0 新建识别')
    assert.equal(create.disabled, false)
    assert.equal(nodes(context.root).some(node => node.role === 'status'), false)
    runtime.messages.length = 0
    assert.match(textOf(context.root), /推理任务超过时间限制/)

    runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
    create.onClick()
    await flush()
    assert.equal(runtime.submissions.length, 2)
    assert.notEqual(runtime.submissions[0].request_id, runtime.submissions[1].request_id)
    assert.doesNotMatch(textOf(context.root), /推理任务超过时间限制/)
  } finally { context.app.unmount() }
})

test('单期重试只重新打开已保存的分类图，取消或已提示的登录过期不重复报警', async () => {
  const context = await mount()
  const expired = new AxiosError('Unauthorized', 'ERR_BAD_REQUEST', undefined, undefined, { status: 401 })
  markRequestErrorNotified(expired)
  const oldGet = runtime.get
  const renders = []
  const errors = [
    new AxiosError('Request failed with status code 409', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 409, data: { code: 409, message: '当前资源繁忙', data: { error_code: 'RESOURCE_BUSY', status: 'SUCCEEDED' } },
    }),
    new CanceledError(),
    expired,
  ]
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  runtime.get = async (url, config) => {
    if (!url.endsWith('/render')) return oldGet(url, config)
    renders.push(url)
    throw errors.shift()
  }
  try {
    await context.select()
    identifyButton(context.root).onClick()
    await flush()
    assert.match(textOf(context.root), /识别结果已保存。分类图暂时打不开，请稍后点“重试分类图”。/)
    assert.equal(runtime.submissions.length, 1)
    button(context.root, '重试分类图').onClick()
    await flush()
    assert.doesNotMatch(textOf(context.root), /网络连接|登录已过期/)
    assert.ok(button(context.root, '清除结果'))
    button(context.root, '重试分类图').onClick()
    await flush()
    assert.deepEqual(renders, Array(3).fill('/identification-results/queued-result/render'))
    assert.equal(runtime.submissions.length, 1)
    assert.deepEqual(runtime.messages, [])
    assert.doesNotMatch(textOf(context.root), /网络连接|登录已过期/)
  } finally { context.app.unmount() }
})

test('单期已提交的任务查询遇到服务器异常，继续查询沿用原任务', async () => {
  const context = await mount()
  runtime.result = async () => {
    throw new AxiosError('Request failed with status code 500', 'ERR_BAD_RESPONSE', undefined, undefined, {
      status: 500, data: { code: 500, message: '服务器出现问题，请联系开发人员', data: { error_code: 'INTERNAL_ERROR' } },
    })
  }
  try {
    await context.select()
    identifyButton(context.root).onClick()
    await flush()
    assert.match(textOf(context.root), /系统出现故障，请联系开发人员。识别任务已提交，暂时查不到最新进度/)
    assert.deepEqual(runtime.messages, [])
    runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
    button(context.root, '立即查询').onClick()
    await flush()
    assert.equal(runtime.submissions.length, 1)
    assert.ok(button(context.root, '清除结果'))
  } finally { context.app.unmount() }
})

test('单期结果已保存且查询时分类图正被使用，继续查询沿用原任务', async () => {
  const context = await mount()
  runtime.result = async () => {
    throw new AxiosError('Request failed with status code 409', 'ERR_BAD_REQUEST', undefined, undefined, {
      status: 409,
      data: {
        code: 409,
        message: '分类图正在使用中',
        data: { error_code: 'RESOURCE_BUSY', status: 'SUCCEEDED', retryable: true, auto_retry: false },
      },
    })
  }
  try {
    await context.select()
    identifyButton(context.root).onClick()
    await flush()
    assert.match(textOf(context.root), /识别结果已保存，分类图暂时打不开。请稍后点“继续查询”/)
    assert.deepEqual(runtime.messages, [])
    runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
    button(context.root, '继续查询').onClick()
    await flush()
    assert.equal(runtime.submissions.length, 1)
    assert.ok(button(context.root, '清除结果'))
    assert.doesNotMatch(textOf(context.root), /分类图暂时打不开/)
  } finally { context.app.unmount() }
})

test('识别结果按格式独立查看失败和成品，重试或下载只操作所选格式', async () => {
  const context = await mount([availableModel], null, sourceImage, 1)
  const exportButton = name => nodes(context.root).find(node => node.tag === 'button' && textOf(node).trim() === name)
  const downloaded = []
  globalThis.document = { createElement: () => ({ click() { downloaded.push(this.href) } }) }
  runtime.result = async () => ({ result_id: 'queued-result', status: 'SUCCEEDED' })
  const ready = query => ({ ...query, id: query.format === 'gpkg' ? 80 : 81, status: 'ready',
    expires_at: new Date(Date.now() + 3600000).toISOString(), size_bytes: 500, reason: null })
  let gpkgFailed = true
  const submitted = []
  runtime.vectorLookup = query => gpkgFailed && query.format === 'gpkg'
    ? { ...query, id: 79, status: 'failed', expires_at: null, size_bytes: null, reason: '缺少原始结果栅格，无法导出矢量' }
    : ready(query)
  runtime.vectorSubmit = query => { submitted.push(query); gpkgFailed = false; return { ...ready(query), created: false } }
  runtime.vectorAuthorize = (id, config) => {
    assert.equal(config.timeout, 1_800_000)
    return { url: `/api/exports/${id}/download/file/recognition` }
  }
  try {
    assert.equal(exportButton('导出矢量'), undefined)
    await context.select()
    identifyButton(context.root).onClick()
    await flush()

    const formatSelect = nodes(context.root).find(node => node.tag === 'select' && node['aria-label'] === '矢量格式')
    assert.ok(formatSelect)
    assert.deepEqual(nodes(formatSelect).filter(node => node.tag === 'option').map(node => textOf(node).trim()), ['GeoPackage', 'Shapefile ZIP'])
    assert.match(textOf(context.root), /缺少原始结果栅格，无法导出矢量/)
    assert.equal(exportButton('重试导出').disabled, false)
    assert.deepEqual(submitted, [])

    formatSelect.onChange({ target: { value: 'shp' } })
    await flush()
    assert.deepEqual(downloaded, [])
    await exportButton('下载矢量').onClick()
    assert.deepEqual(downloaded, ['/api/exports/81/download/file/recognition'])
    assert.doesNotMatch(textOf(context.root), /缺少原始结果栅格/)

    formatSelect.onChange({ target: { value: 'gpkg' } })
    await flush()
    await exportButton('重试导出').onClick()
    assert.deepEqual(submitted, [{ source: 'identification', result_id: 'queued-result', format: 'gpkg' }])
    assert.deepEqual(downloaded, ['/api/exports/81/download/file/recognition', '/api/exports/80/download/file/recognition'])
  } finally {
    context.app.unmount()
    delete globalThis.document
  }
})
