import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import { shallowReactive } from 'vue'
import { createTestServer } from '../support/vite.mjs'

const server = await createTestServer({
  server: { hmr: false },
})

const { createChangeSession } = await server.ssrLoadModule(
  '/src/views/change/classification/changeSession.ts',
)

test.after(async () => {
  await server.close()
})

const modelA = {
  id: 10,
  model_name: '地物模型 A',
  model_type: 'land-cover', business_capabilities: ['land-cover'],
  production_version_id: 1,
  version: { id: 1, status: 'AVAILABLE', version: 'v1' },
  description: null,
}
const modelB = { ...modelA, id: 11, model_name: '地物模型 B' }

const beforeImage = {
  id: 1,
  image_name: '变化前影像',
  content_version: 'a'.repeat(32),
  resolution: 10,
  capture_date: '2026-01-01',
  satellite: '高分一号',
  image_type: '多光谱',
  region_code: '330100',
  img_path: null,
  bbox: [100, 30, 102, 31],
  layer_name: 'before',
  wms_url: 'http://localhost/geoserver/wms',
  upload_time: null,
}
const afterImage = { ...beforeImage, id: 2, content_version: 'b'.repeat(32), image_name: '变化后影像', layer_name: 'after' }

const classes = [
  { id: 0, name: '其他／背景' },
  { id: 1, name: '水系' },
  { id: 2, name: '林地' },
  { id: 3, name: '道路' },
  { id: 4, name: '种植土地' },
  { id: 5, name: '房屋建筑' },
]

class ManualScheduler {
  nextId = 1
  tasks = new Map()
  delays = []

  setTimeout(callback, delay) {
    const id = this.nextId
    this.nextId += 1
    this.tasks.set(id, callback)
    this.delays.push(delay)
    return id
  }

  clearTimeout(id) {
    this.tasks.delete(id)
  }

  async runNext() {
    const entry = this.tasks.entries().next().value
    assert.notEqual(entry, undefined, 'expected a scheduled poll')
    const [id, callback] = entry
    this.tasks.delete(id)
    await callback()
  }
}

class MemoryStorage {
  values = new Map()

  getItem(key) {
    return this.values.get(key) ?? null
  }

  setItem(key, value) {
    this.values.set(key, value)
  }

  removeItem(key) {
    this.values.delete(key)
  }
}

function processingChange(requestId, {
  phase = 'PREPARING',
  before = 'PENDING',
  after = 'PENDING',
} = {}) {
  const period = (name, status) => status === 'SUCCEEDED'
    ? { status, result_id: `${name}-result`, identity_sha256: `${name}-identity` }
    : { status }
  return {
    request_id: requestId,
    status: 'PROCESSING',
    phase,
    inputs: {
      before_image_id: 1,
      after_image_id: 2,
      model_id: 10,
    },
    periods: {
      before: period('before', before),
      after: period('after', after),
    },
    started_at: '2026-09-10T00:00:00Z',
    heartbeat_at: '2026-09-10T00:00:01Z',
    completed_at: null,
  }
}

function succeededChange(requestId) {
  const matrix = Array.from({ length: 6 }, (_, row) => (
    Array.from({ length: 6 }, (_, column) => row === column ? 10_000 : 0)
  ))
  return {
    ...processingChange(requestId, {
      phase: 'SUCCEEDED',
      before: 'SUCCEEDED',
      after: 'SUCCEEDED',
    }),
    status: 'SUCCEEDED',
    result_id: 150,
    completed_at: '2026-09-10T00:00:05Z',
    calculated_at: '2026-09-10T00:00:05Z',
    classes,
    before: {
      result_id: 'before-result',
      identity_sha256: 'before-identity',
      source_image_id: 1,
    },
    after: {
      result_id: 'after-result',
      identity_sha256: 'after-identity',
      source_image_id: 2,
    },
    matrix_m2: matrix,
    common_valid_area_m2: 60_000,
    grid: {
      crs: 'EPSG:4326',
      transform: [0.01, 0, 110, 0, -0.01, 30],
      width: 6,
      height: 1,
      bounds: [110, 29.99, 110.06, 30],
    },
  }
}

function backendFailure({
  requestId,
  errorCode = 'IDENTIFICATION_EXECUTION_FAILED',
  retryable = true,
  inputs,
} = {}) {
  return {
    isAxiosError: true,
    message: 'Request failed',
    response: {
      status: 422,
      data: {
        message: '识别执行失败',
        data: {
          request_id: requestId,
          status: 'FAILED',
          phase: 'FAILED',
          error_code: errorCode,
          retryable,
          inputs,
          periods: {
            after: { status: 'FAILED', reason: '模型推理失败' },
          },
        },
      },
    },
  }
}

test('相同输入的失败任务再次提交时新建检测，仍可单独选择重试原任务', async () => {
  const context = setup({
    getImpl: requestId => { throw backendFailure({ requestId }) },
  })
  await selectInputs(context.session)
  await context.session.detectChange()
  const originalRequestId = context.calls.create[0].request_id
  await context.scheduler.runNext()
  assert.equal(context.session.view.value.change.kind, 'failed')
  await context.session.detectChange()
  assert.equal(context.calls.create.length, 2)
  assert.notEqual(context.calls.create[1].request_id, originalRequestId)
  assert.deepEqual(context.calls.retry, [])
})

test('分类对比查询到取消后停止轮询，保留两期选择供明确新建', async () => {
  const context = setup({
    createImpl: async payload => ({
      ...processingChange(payload.request_id), task_id: 34, current_attempt_no: 1, can_cancel: true,
    }),
    getImpl: async requestId => ({
      ...processingChange(requestId), status: 'CANCELLED', phase: 'CANCELLED', task_id: 34,
      current_attempt_no: 1, can_cancel: false, completed_at: '2026-09-10T00:00:03Z',
    }),
  })
  await selectInputs(context.session)
  await context.session.detectChange()
  const originalRequestId = context.calls.create[0].request_id
  assert.equal(context.session.view.value.canCancel, true)
  await context.scheduler.runNext()
  assert.equal(context.session.view.value.change.kind, 'cancelled')
  assert.equal(context.session.view.value.canCancel, false)
  assert.equal(context.session.view.value.canRetryChange, false)
  assert.equal(context.session.view.value.canDetectChange, true)
  assert.equal(context.session.view.value.beforeImage.id, 1)
  assert.equal(context.session.view.value.afterImage.id, 2)
  assert.deepEqual(context.calls.get, [originalRequestId])
  await context.session.detectChange()
  assert.equal(context.calls.create.length, 2)
  assert.notEqual(context.calls.create[1].request_id, originalRequestId)
  assert.deepEqual(context.calls.retry, [])
})

test('分类对比仅保留已完整保存的一期，停止后按相同条件明确新建', async () => {
  let reads = 0
  const periods = {
    before: { status: 'SUCCEEDED', result_id: 'saved-before', identity_sha256: 'a'.repeat(64) },
    after: { status: 'PROCESSING', task_status: 'RUNNING' },
  }
  const context = setup({
    createImpl: async payload => ({
      ...processingChange(payload.request_id), task_id: 34, current_attempt_no: 1, can_stop: true, periods,
    }),
    getImpl: async requestId => {
      const status = ++reads === 1 ? 'STOPPING' : 'STOPPED'
      return {
        ...processingChange(requestId), status, phase: status, task_id: 34, current_attempt_no: 1,
        can_stop: false, periods, stop_preserves_shared_work: true,
      }
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()
  assert.equal(context.session.view.value.canStop, true)
  await context.scheduler.runNext()
  assert.equal(context.session.view.value.change.progress.phase, 'STOPPING')
  assert.equal(context.session.view.value.canDetectChange, false)
  await context.scheduler.runNext()
  const view = context.session.view.value
  assert.equal(view.change.kind, 'stopped')
  assert.equal(view.before.resultId, 'saved-before')
  assert.equal(view.after.kind, 'stopped')
  assert.equal(view.beforeImage.id, 1)
  assert.equal(view.afterImage.id, 2)
  assert.equal(view.canRetryChange, false)
  await context.session.detectChange()
  assert.equal(context.calls.create.length, 2)
  assert.notEqual(context.calls.create[1].request_id, context.calls.create[0].request_id)
  assert.deepEqual(context.calls.retry, [])
})

test('提交保留选择时的模型与影像内容版本，并展示服务端实际受理的模型', async () => {
  const models = shallowReactive([modelA])
  const context = setup({
    models,
    createImpl: async payload => ({
      ...processingChange(payload.request_id),
      model: { id: 10, name: '地物模型 A', version_id: 2, version: 'v2', status: 'CURRENT' },
    }),
  })
  await context.session.selectModel(10)
  await context.session.selectImage('before', { ...beforeImage, content_version: 'a'.repeat(32) })
  await context.session.selectImage('after', { ...afterImage, content_version: 'b'.repeat(32) })
  models[0] = { ...modelA, production_version_id: 2, version: { id: 2, status: 'AVAILABLE', version: 'v2' } }
  await context.session.detectChange()

  const [submission] = context.calls.create
  assert.equal(submission.selected_model_version_id, 1)
  assert.equal(submission.before_image_content_version, 'a'.repeat(32))
  assert.equal(submission.after_image_content_version, 'b'.repeat(32))
  assert.equal(context.session.view.value.selectedVersion?.version, 'v1')
  assert.equal(context.session.view.value.actualModel?.version, 'v2')
})

test('失败任务刷新后查回同一任务的最新尝试并显示最新进度', async () => {
  const failedModel = { id: 10, name: '地物模型 A', version_id: 1, version: 'v1', status: 'RETAINED' }
  const first = setup({
    getImpl: requestId => ({
      ...processingChange(requestId), status: 'FAILED', error_data: { retryable: true },
      error_message: '后期识别失败', model: failedModel, task_id: 62,
    }),
  })
  await selectInputs(first.session)
  await first.session.detectChange()
  await first.scheduler.runNext()
  const original = first.calls.create[0].request_id
  first.session.destroy()

  const second = setup({
    storage: first.storage,
    getImpl: requestId => requestId === original
      ? {
        ...processingChange(requestId), status: 'FAILED', error_data: { retryable: true },
        latest_request_id: 'latest-attempt', task_id: 62, model: failedModel,
      }
      : { ...processingChange(requestId), task_id: 62, model: failedModel },
  })
  await second.scheduler.runNext()
  assert.deepEqual(second.calls.get, [original, 'latest-attempt'])
  assert.deepEqual(second.calls.create, [])
  assert.deepEqual(second.calls.retry, [])
  assert.equal(second.session.view.value.change.kind, 'confirming')
  assert.equal(second.session.view.value.change.requestId, 'latest-attempt')
  assert.equal(second.session.view.value.actualModel?.version, 'v1')
})

test('原版本刚停用而拒绝重试时仍显示原失败记录，可用当前版本新建', async () => {
  let enabled = true
  const current = { id: 10, name: '地物模型 A', version_id: 2, version: 'v2', status: 'CURRENT' }
  const context = setup({
    getImpl: requestId => ({
      ...processingChange(requestId), status: 'FAILED', error_data: { retryable: enabled },
      error_message: '后期识别失败', task_id: 62, current_model: current,
      model: { ...current, version_id: 1, version: 'v1', status: enabled ? 'RETAINED' : 'OFFLINE' },
    }),
    retryImpl: (_requestId, payload) => {
      enabled = false
      throw queryHttpError(409, { request_id: payload.request_id, error_code: 'MODEL_VERSION_UNAVAILABLE' })
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()
  const original = context.calls.create[0].request_id
  await context.scheduler.runNext()
  assert.equal(context.session.view.value.canRetryChange, true)

  await context.session.retryChange()
  assert.equal(context.session.view.value.change.kind, 'failed')
  assert.equal(context.session.view.value.change.reason, '后期识别失败')
  assert.equal(context.session.view.value.change.requestId, original)
  assert.equal(context.session.view.value.canRetryChange, false)
  assert.equal(context.session.view.value.actualModel?.status, 'OFFLINE')
  await context.session.detectChange()
  assert.equal(context.calls.create[1].selected_model_version_id, 2)
})

test('从任务页新建后刷新优先查新编号，其他任务和账号各自恢复', async () => {
  const original = 'failed-from-task-center'
  const inputs = { beforeImage, afterImage, modelId: 10 }
  const first = setup({
    taskId: 62,
    createImpl: () => { throw new AxiosError('Network Error', 'ERR_NETWORK') },
    getImpl: requestId => {
      if (requestId === original) {
        return { ...processingChange(requestId), status: 'FAILED', task_id: 62, error_data: { retryable: true } }
      }
      throw new AxiosError('Network Error', 'ERR_NETWORK')
    },
  })
  await first.session.resumeChange(original, inputs)
  await first.session.detectChange()
  const [submission] = first.calls.create
  first.session.destroy()

  const otherTask = setup({ taskId: 63, storage: first.storage })
  const otherUser = setup({ taskId: 62, userId: 8, storage: first.storage })
  assert.equal(otherTask.session.view.value.change.kind, 'idle')
  assert.equal(otherUser.session.view.value.change.kind, 'idle')

  const restored = setup({ taskId: 62, storage: first.storage })
  await restored.session.resumeChange(original, inputs)
  assert.deepEqual(restored.calls.get, [submission.request_id])
  assert.deepEqual(restored.calls.create, [])
  assert.deepEqual(restored.calls.retry, [])
  assert.equal(restored.session.view.value.change.kind, 'ready')
})

test('重试共享在途结果时显示复用任务，重新打开原任务仍查询自己的记录', async () => {
  const original = 'original-failed'
  const inputs = { beforeImage, afterImage, modelId: 10 }
  const failure = requestId => ({
    ...processingChange(requestId), status: 'FAILED', task_id: 62, error_data: { retryable: true },
  })
  const context = setup({
    taskId: 62,
    getImpl: failure,
    retryImpl: (_requestId, payload) => ({
      ...processingChange(payload.request_id), task_id: 63, disposition: 'MERGED', canonical_request_id: 'shared-active',
    }),
  })
  await context.session.resumeChange(original, inputs)
  await context.session.retryChange()
  assert.equal(context.session.view.value.change.kind, 'confirming')
  assert.equal(context.session.view.value.taskId, 63)
  assert.equal(context.session.view.value.disposition, 'MERGED')
  context.session.destroy()

  const reopened = setup({ taskId: 62, storage: context.storage, getImpl: failure })
  await reopened.session.resumeChange(original, inputs)
  assert.deepEqual(reopened.calls.get, [original])
  assert.equal(reopened.session.view.value.change.kind, 'failed')
})

test('已完成的对比刷新后按原提交找回两期顺序和结果，只读取成品', async () => {
  const first = setup({ createImpl: payload => succeededChange(payload.request_id) })
  await selectInputs(first.session)
  await first.session.detectChange()
  first.session.destroy()
  const [original] = first.calls.create
  const restored = setup({ storage: first.storage })
  await restored.scheduler.runNext()
  assert.deepEqual(restored.calls.get, [original.request_id])
  assert.deepEqual(restored.calls.area, [])
  assert.deepEqual(restored.calls.create, [])
  assert.equal(restored.session.view.value.change.kind, 'ready')
  assert.equal(restored.session.view.value.beforeImage.id, beforeImage.id)
  assert.equal(restored.session.view.value.afterImage.id, afterImage.id)
})

function setup({
  createImpl,
  getImpl,
  retryImpl,
  areaImpl,
  scheduler = new ManualScheduler(),
  storage = new MemoryStorage(),
  userId = 7,
  taskId,
  models = [modelA, modelB],
} = {}) {
  const calls = {
    create: [],
    get: [],
    retry: [],
    area: [],
  }
  const api = {
    modelCatalog: () => ({ models, status: 'ready' }),
    createChangeResult: async payload => {
      calls.create.push(payload)
      return createImpl === undefined
        ? processingChange(payload.request_id)
        : createImpl(payload)
    },
    getChangeResult: async requestId => {
      calls.get.push(requestId)
      return getImpl === undefined
        ? succeededChange(requestId)
        : getImpl(requestId)
    },
    retryChangeResult: async (requestId, payload) => {
      calls.retry.push({ requestId, payload })
      return retryImpl === undefined
        ? processingChange(payload.request_id)
        : retryImpl(requestId, payload)
    },
    calculateIdentificationResultAreas: async (resultId, identitySha256) => {
      calls.area.push({ resultId, identitySha256 })
      return areaImpl === undefined
        ? {
          result_id: resultId,
          identity_sha256: identitySha256,
          area_status: 'SUCCEEDED',
          class_area_m2: [1, 2, 3, 4, 5, 6],
          area_completed_at: '2026-09-10T00:00:06Z',
          area_failure_detail: null,
        }
        : areaImpl(resultId, identitySha256)
    },
  }
  const session = createChangeSession(api, { userId, taskId, scheduler, storage })
  return { session, scheduler, storage, calls }
}

async function selectInputs(session) {
  await session.selectModel(10)
  await session.selectImage('before', beforeImage)
  await session.selectImage('after', afterImage)
}

test('提交被 503 拒绝后结束两期待处理状态，清除恢复记录且不再查询不存在的任务', async () => {
  const reason = '第一阶段暂不支持新建变化检测任务'
  const context = setup({
    createImpl: async () => {
      throw {
        isAxiosError: true,
        response: { status: 503, data: { message: reason, data: { error_code: 'CHANGE_DETECTION_DISABLED' } } },
      }
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()

  for (const period of ['before', 'after']) {
    assert.equal(context.session.view.value[period].kind, 'empty')
    await context.session.refresh(period)
  }
  assert.equal(context.session.view.value.change.kind, 'rejected')
  assert.match(context.session.view.value.change.reason, new RegExp(`${reason}.*仍保留在本页`))
  assert.equal(context.scheduler.tasks.size, 0)
  assert.equal(context.storage.getItem('change-analysis:7'), null)
  assert.deepEqual(context.calls.get, [])
})

test('选定共用模型和两期影像后即可一键检测，无需预先解析识别结果', async () => {
  const context = setup()
  await selectInputs(context.session)

  assert.deepEqual(context.session.view.value.models.map(model => model.id), [10, 11])
  assert.equal(context.session.view.value.before.kind, 'empty')
  assert.equal(context.session.view.value.after.kind, 'empty')
  assert.equal(context.session.view.value.canDetectChange, true)
})

test('提交两期影像、模型和选择时版本，并轮询至矩阵与面积就绪', async () => {
  const responses = []
  const context = setup({
    getImpl: async requestId => responses.shift() ?? succeededChange(requestId),
  })
  await selectInputs(context.session)
  responses.push(
    processingChange('replace', {
      phase: 'ENSURING_BEFORE',
      before: 'PROCESSING',
      after: 'PENDING',
    }),
  )

  await context.session.detectChange()
  const requestId = context.calls.create[0].request_id
  responses[0].request_id = requestId

  assert.deepEqual(context.calls.create[0], {
    request_id: requestId,
    before_image_id: 1,
    after_image_id: 2,
    model_id: 10,
    before_image_content_version: 'a'.repeat(32),
    after_image_content_version: 'b'.repeat(32),
    selected_model_version_id: 1,
    selected_model_version: 'v1',
  })
  assert.equal(context.session.view.value.change.kind, 'confirming')
  assert.equal(context.scheduler.tasks.size, 1)

  await context.scheduler.runNext()
  assert.equal(context.session.view.value.before.kind, 'processing')
  assert.equal(context.session.view.value.after.kind, 'queued')

  await context.scheduler.runNext()
  assert.equal(context.session.view.value.change.kind, 'ready')
  assert.equal(context.session.view.value.before.kind, 'ready')
  assert.equal(context.session.view.value.after.kind, 'ready')
  assert.deepEqual(context.calls.area, [
    { resultId: 'before-result', identitySha256: 'before-identity' },
    { resultId: 'after-result', identitySha256: 'after-identity' },
  ])
  assert.equal(context.scheduler.tasks.size, 0)
})

test('两期分类齐备后加快矩阵和自动制图查询，共享一个在途请求', async () => {
  const pendingMatrix = Promise.withResolvers()
  const context = setup({
    getImpl: async requestId => {
      if (context.calls.get.length === 1) {
        return processingChange(requestId, { phase: 'COMPUTING_MATRIX', before: 'SUCCEEDED', after: 'SUCCEEDED' })
      }
      if (context.calls.get.length === 2) return pendingMatrix.promise
      return { ...succeededChange(requestId), matrix_status: 'READY', mapping_status: 'SUCCEEDED' }
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()
  const requestId = context.calls.create[0].request_id
  assert.deepEqual(context.scheduler.delays, [2000])

  await context.scheduler.runNext()
  assert.deepEqual(context.scheduler.delays, [2000, 1000])
  const querying = context.scheduler.runNext()
  await context.session.refresh()
  assert.deepEqual(context.calls.get, [requestId, requestId])

  const matrix = {
    ...succeededChange(requestId),
    status: 'PROCESSING', phase: 'GENERATING_ARTIFACTS', completed_at: null,
    matrix_status: 'READY', mapping_status: 'RUNNING',
  }
  pendingMatrix.resolve(matrix)
  await querying
  assert.equal(context.session.view.value.change.result.mapping_status, 'RUNNING')
  assert.deepEqual(context.scheduler.delays, [2000, 1000, 1000])

  await context.scheduler.runNext()
  assert.equal(context.session.view.value.change.kind, 'ready')
  assert.equal(context.scheduler.tasks.size, 0)
  assert.deepEqual(context.calls.create.map(item => item.request_id), [requestId])
})

test('POST 即使重放已完成任务也按响应内容直接完成且不再排轮询', async () => {
  const context = setup({
    createImpl: async payload => succeededChange(payload.request_id),
  })
  await selectInputs(context.session)

  await context.session.detectChange()

  assert.equal(context.session.view.value.change.kind, 'ready')
  assert.equal(context.scheduler.tasks.size, 0)
  assert.equal(context.calls.area.length, 2)
})

test('复用结果已有面积时直接展示，仅对缺失面积的一期调用统计', async () => {
  const reused = succeededChange('replace')
  reused.before.area_status = 'SUCCEEDED'
  reused.before.class_area_m2 = [10, 20, 30, 40, 50, 60]
  reused.before.area_completed_at = '2026-09-10T00:00:03Z'
  reused.before.area_failure_detail = null
  const context = setup({
    createImpl: async payload => ({ ...reused, request_id: payload.request_id }),
  })
  await selectInputs(context.session)

  await context.session.detectChange()

  assert.equal(context.session.view.value.before.kind, 'ready')
  assert.deepEqual(context.session.view.value.before.classAreaM2, [10, 20, 30, 40, 50, 60])
  assert.equal(context.session.view.value.after.kind, 'ready')
  assert.deepEqual(context.calls.area, [
    { resultId: 'after-result', identitySha256: 'after-identity' },
  ])
})

test('新对比响应查询期次文件状态时不发起面积写入', async () => {
  const context = setup({
    getImpl: async requestId => {
      const result = succeededChange(requestId)
      result.before.artifact_check = { status: 'AVAILABLE', missing: [] }
      result.before.area_status = 'NOT_COMPUTED'
      result.after.artifact_check = { status: 'UNREADABLE', missing: [] }
      result.after.area_status = 'SUCCEEDED'
      result.after.class_area_m2 = [2, 3, 4, 5, 6, 7]
      return result
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()
  await context.scheduler.runNext()
  assert.deepEqual(context.calls.area, [])
  assert.equal(context.session.view.value.change.kind, 'ready')
  assert.deepEqual(context.session.view.value.after.classAreaM2, [2, 3, 4, 5, 6, 7])
})

function queryHttpError(status) {
  return new AxiosError(`Request failed with status code ${status}`, 'ERR_BAD_RESPONSE', undefined, undefined, {
    status,
    data: '',
  })
}

function submissionRejection(requestId, canResubmit) {
  const error = queryHttpError(409)
  error.response.data = {
    code: error.response.status,
    message: canResubmit
      ? '这次变化分析未受理。仍使用原影像、顺序和模型版本时，可以按原编号补交一次。'
      : '原影像内容或模型版本已更新。请核对最新资料，再开始新的检测。',
    data: {
      request_id: requestId,
      error_code: canResubmit ? 'CHANGE_SUBMISSION_TEMPORARILY_REJECTED' : 'INPUT_VERSION_UNAVAILABLE',
      submission_status: 'not_accepted',
      can_resubmit: canResubmit,
    },
  }
  return error
}

for (const error of [new AxiosError('timeout', 'ECONNABORTED'), new AxiosError('Network Error', 'ERR_NETWORK'), queryHttpError(504)]) {
  test(`提交遇到 ${error.message} 时立即用原编号查询一次，不重发提交`, async () => {
    const confirmation = Promise.withResolvers()
    const querying = Promise.withResolvers()
    const context = setup({
      createImpl: async () => { throw error },
      getImpl: async requestId => {
        querying.resolve()
        return confirmation.promise.then(() => succeededChange(requestId))
      },
    })
    await selectInputs(context.session)
    const submission = context.session.detectChange()
    await Promise.race([submission, querying.promise])
    const requestId = context.calls.create[0].request_id

    assert.deepEqual(context.calls.get, [requestId])
    assert.equal(context.session.view.value.change.kind, 'confirming')
    assert.match(context.session.view.value.change.reason, /正在核对检测任务是否已提交。原任务编号已保留.*勿重复提交/)
    assert.deepEqual(context.scheduler.delays, [])
    confirmation.resolve()
    await submission
    assert.equal(context.session.view.value.change.kind, 'ready')
    assert.equal(context.calls.create.length, 1)
    assert.deepEqual(context.calls.retry, [])
    assert.equal(context.scheduler.tasks.size, 0)
  })
}

for (const error of [queryHttpError(404), new AxiosError('timeout', 'ETIMEDOUT'), queryHttpError(503)]) {
  test(`提交确认持续遇到 ${error.message} 时按原编号有限查询后暂停`, async () => {
    const context = setup({
      createImpl: async () => { throw queryHttpError(504) },
      getImpl: async () => { throw error },
    })
    await selectInputs(context.session)
    await context.session.detectChange()

    const requestId = context.calls.create[0].request_id
    assert.deepEqual(context.calls.get, [requestId])
    assert.equal(context.session.view.value.change.kind, 'confirming')
    for (let attempt = 0; attempt < 3; attempt += 1) await context.scheduler.runNext()
    assert.equal(context.session.view.value.change.kind, 'query-paused')
    assert.equal(/暂未查到任务/.test(context.session.view.value.change.reason), error.response?.status === 404)
    assert.deepEqual(context.scheduler.delays, [2000, 4000, 8000])
    assert.deepEqual(context.calls.get, [requestId, requestId, requestId, requestId])
    assert.equal(context.calls.create.length, 1)
    assert.deepEqual(context.calls.retry, [])
  })
}

test('提交超时后首次查不到，自动查询同一个编号可找回已受理结果', async () => {
  let firstQuery = true
  const context = setup({
    createImpl: async () => { throw queryHttpError(504) },
    getImpl: async requestId => {
      if (!firstQuery) return succeededChange(requestId)
      firstQuery = false
      throw queryHttpError(404)
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()
  const requestId = context.calls.create[0].request_id

  assert.equal(context.session.view.value.change.kind, 'confirming')
  await context.scheduler.runNext()
  assert.equal(context.session.view.value.change.kind, 'ready')
  assert.deepEqual(context.calls.get, [requestId, requestId])
  assert.equal(context.calls.create.length, 1)
})

test('已受理任务暂时查不到时，刷新保留进度并继续查询原编号', async () => {
  const first = setup({ getImpl: async () => { throw queryHttpError(404) } })
  await selectInputs(first.session)
  await first.session.detectChange()
  const requestId = first.calls.create[0].request_id
  await first.scheduler.runNext()
  const checking = first.session.view.value.change
  assert.equal(checking.kind, 'confirming')
  assert.match(checking.reason, /正在核对任务状态/)
  assert.deepEqual(first.calls.get, [requestId])
  assert.equal(first.scheduler.tasks.size, 1)
  first.session.destroy()

  const restored = setup({ storage: first.storage })
  assert.equal(restored.session.view.value.selectedModelId, 10)
  assert.equal(restored.session.view.value.beforeImage.id, 1)
  assert.equal(restored.session.view.value.afterImage.id, 2)
  const progress = restored.session.view.value.change.progress
  assert.equal(progress.phase, checking.progress.phase)
  assert.equal(progress.updatedAt, checking.progress.updatedAt)
  assert.equal(progress.periods.before.status, checking.progress.periods.before.status)
  assert.deepEqual(restored.calls.get, [])
  assert.equal(restored.scheduler.tasks.size, 1)

  await restored.session.refreshChange()
  assert.deepEqual(restored.calls.get, [requestId])
  assert.equal(restored.session.view.value.change.kind, 'ready')
  assert.deepEqual(restored.calls.create, [])
})

test('单次确认查到处理中后才按两秒间隔跟进原任务', async () => {
  let confirming = true
  const context = setup({
    createImpl: async () => { throw queryHttpError(504) },
    getImpl: async requestId => confirming ? processingChange(requestId) : succeededChange(requestId),
  })
  await selectInputs(context.session)
  await context.session.detectChange()

  const requestId = context.calls.create[0].request_id
  assert.deepEqual(context.calls.get, [requestId])
  assert.deepEqual(context.scheduler.delays, [2000])
  confirming = false
  await context.scheduler.runNext()
  assert.deepEqual(context.calls.get, [requestId, requestId])
  assert.equal(context.session.view.value.change.kind, 'ready')
  assert.equal(context.calls.create.length, 1)
})

test('服务端明确返回 409 输入冲突时保留输入，不查询或重复提交', async () => {
  const message = '检测编号已用于另一组影像，请重新开始检测'
  const context = setup({ createImpl: async payload => {
    const error = queryHttpError(409)
    error.response.data = { message, data: { request_id: payload.request_id, error_code: 'REQUEST_ID_CONFLICT' } }
    throw error
  } })
  await selectInputs(context.session)
  await context.session.detectChange()

  assert.equal(context.session.view.value.change.kind, 'rejected')
  assert.match(context.session.view.value.change.reason, new RegExp(`${message}.*仍保留在本页`))
  assert.equal(context.session.view.value.change.errorCode, 'REQUEST_ID_CONFLICT')
  assert.equal(context.calls.create.length, 1)
  assert.deepEqual(context.calls.get, [])
  assert.deepEqual(context.scheduler.delays, [])
})

test('服务端明确允许补交时原样补交一次，补交未确认时只查询原编号', async () => {
  let first = true
  let firstQuery = true
  const context = setup({
    createImpl: async payload => {
      if (!first) throw new AxiosError('timeout', 'ECONNABORTED')
      first = false
      throw submissionRejection(payload.request_id, true)
    },
    getImpl: async requestId => {
      if (!firstQuery) return succeededChange(requestId)
      firstQuery = false
      throw queryHttpError(404)
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()

  const [firstSubmission, resubmission] = context.calls.create
  assert.deepEqual(resubmission, firstSubmission)
  assert.deepEqual(context.calls.get, [firstSubmission.request_id])
  assert.equal(context.session.view.value.change.kind, 'confirming')

  await context.scheduler.runNext()
  assert.deepEqual(context.calls.get, [firstSubmission.request_id, firstSubmission.request_id])
  assert.equal(context.session.view.value.change.kind, 'ready')
  assert.equal(context.calls.create.length, 2)
})

for (const [name, alter] of [
  ['错误码不符', error => { error.response.data.data.error_code = 'INPUT_VERSION_UNAVAILABLE' }],
  ['HTTP 状态不符', error => { error.response.status = 200 }],
  ['响应码不符', error => { error.response.data.code = 422 }],
  ['未受理标记缺失', error => { delete error.response.data.data.submission_status }],
]) {
  test(`补交许可的${name}时只核对原编号`, async () => {
    const context = setup({
      createImpl: async payload => {
        const error = submissionRejection(payload.request_id, true)
        alter(error)
        throw error
      },
    })
    await selectInputs(context.session)
    await context.session.detectChange()

    const [submitted] = context.calls.create
    assert.equal(context.calls.create.length, 1)
    assert.deepEqual(context.calls.get, [submitted.request_id])
    assert.equal(context.session.view.value.change.kind, 'ready')
  })
}

test('提交回执丢失后若查询明确允许补交，沿用原输入和编号', async () => {
  let first = true
  const context = setup({
    createImpl: async payload => {
      if (!first) return succeededChange(payload.request_id)
      first = false
      throw new AxiosError('Network Error', 'ERR_NETWORK')
    },
    getImpl: async requestId => { throw submissionRejection(requestId, true) },
  })
  await selectInputs(context.session)
  await context.session.detectChange()

  const [firstSubmission, resubmission] = context.calls.create
  assert.deepEqual(context.calls.get, [firstSubmission.request_id])
  assert.deepEqual(resubmission, firstSubmission)
  assert.equal(context.session.view.value.change.kind, 'ready')
})

test('刷新先查询原提交，明确许可后补交一次，再刷新仍只查原编号', async () => {
  const disconnected = () => { throw new AxiosError('Network Error', 'ERR_NETWORK') }
  const first = setup({ createImpl: disconnected, getImpl: disconnected })
  await selectInputs(first.session)
  await first.session.detectChange()
  const [original] = first.calls.create
  first.session.destroy()

  let successfulQueries = 0
  const second = setup({
    storage: first.storage,
    createImpl: disconnected,
    getImpl: requestId => {
      if (successfulQueries++ === 0) throw submissionRejection(requestId, true)
      return disconnected()
    },
  })
  await second.scheduler.runNext()
  assert.deepEqual(second.calls.create, [original])
  second.session.destroy()

  const third = setup({ storage: first.storage })
  await third.scheduler.runNext()
  assert.deepEqual(third.calls.get, [original.request_id])
  assert.deepEqual(third.calls.create, [])
  assert.equal(third.session.view.value.change.kind, 'ready')
})

test('已自动补交一次后再次收到补交通知，停止补交并提示可发起新检测', async () => {
  const context = setup({
    createImpl: async payload => { throw submissionRejection(payload.request_id, true) },
  })
  await selectInputs(context.session)
  await context.session.detectChange()

  assert.equal(context.calls.create.length, 2)
  assert.equal(context.session.view.value.change.kind, 'rejected')
  assert.match(context.session.view.value.change.reason, /未受理.*可重新检测/)
  assert.deepEqual(context.calls.get, [])
})

test('重试失败任务收到明确补交许可时，沿用原重试接口和本次重试编号', async () => {
  let firstRetry = true
  const context = setup({
    createImpl: async payload => { throw backendFailure({ requestId: payload.request_id }) },
    retryImpl: async (_originalId, payload) => {
      if (!firstRetry) return succeededChange(payload.request_id)
      firstRetry = false
      throw submissionRejection(payload.request_id, true)
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()
  await context.session.retryChange()

  const [firstRetryRequest, repeatedRetryRequest] = context.calls.retry
  assert.equal(firstRetryRequest.requestId, context.calls.create[0].request_id)
  assert.notEqual(firstRetryRequest.payload.request_id, firstRetryRequest.requestId)
  assert.deepEqual(repeatedRetryRequest, firstRetryRequest)
  assert.equal(context.calls.create.length, 1)
  assert.equal(context.session.view.value.change.kind, 'ready')
})

test('补交时服务端确认原资料或版本失效，保留有效选择并展示原因', async () => {
  let first = true
  const context = setup({
    createImpl: async payload => {
      const rejection = submissionRejection(payload.request_id, first)
      first = false
      throw rejection
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()

  assert.equal(context.session.view.value.change.kind, 'rejected')
  assert.match(context.session.view.value.change.reason, /原影像内容或模型版本已更新/)
  assert.equal(context.session.view.value.beforeImage.id, 1)
  assert.equal(context.session.view.value.afterImage.id, 2)
  assert.equal(context.calls.create.length, 2)
  assert.deepEqual(context.calls.get, [])
  assert.equal(context.scheduler.tasks.size, 0)
})

test('核对期间已看到生产版本改变，即使服务端许可也不自动补交', async () => {
  const models = shallowReactive([modelA])
  const context = setup({
    models,
    createImpl: async () => { throw new AxiosError('timeout', 'ECONNABORTED') },
    getImpl: async requestId => {
      models[0] = { ...modelA, production_version_id: 2, version: { id: 2, status: 'AVAILABLE', version: 'v2' } }
      throw submissionRejection(requestId, true)
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()

  assert.equal(context.session.view.value.change.kind, 'rejected')
  assert.equal(context.calls.create.length, 1)
  assert.equal(context.scheduler.tasks.size, 0)
})

for (const error of [
  queryHttpError(500), queryHttpError(502), queryHttpError(503), queryHttpError(504),
  new AxiosError('Network Error', 'ERR_NETWORK'),
  new AxiosError('timeout', 'ECONNABORTED'),
  new AxiosError('timeout', 'ETIMEDOUT'),
  new AxiosError('connection reset', 'ECONNRESET'),
]) {
  test(`查询遇到 ${error.message} (${error.code}) 后保留任务并自动恢复矩阵`, async () => {
    let unavailable = true
    const context = setup({
      getImpl: async requestId => {
        if (unavailable) throw error
        return succeededChange(requestId)
      },
    })
    await selectInputs(context.session)
    await context.session.detectChange()
    const requestId = context.calls.create[0].request_id

    await context.scheduler.runNext()
    assert.equal(context.session.view.value.change.kind, 'confirming')
    assert.equal(JSON.parse(context.storage.getItem('change-analysis:7')).requestId, requestId)
    assert.equal(context.scheduler.tasks.size, 1)

    unavailable = false
    await context.scheduler.runNext()
    assert.equal(context.session.view.value.change.kind, 'ready')
    assert.deepEqual(context.calls.get, [requestId, requestId])
    assert.equal(context.calls.create.length, 1)
    assert.equal(context.calls.retry.length, 0)
    assert.equal(JSON.parse(context.storage.getItem('change-analysis:7')).requestId, requestId)
  })
}

test('已受理任务连续查询异常时保留进度并逐步延长查询间隔，仍可立即查询', async () => {
  let unavailable = true
  const context = setup({
    createImpl: async payload => processingChange(payload.request_id, {
      phase: 'ENSURING_AFTER', before: 'SUCCEEDED', after: 'PROCESSING',
    }),
    getImpl: async requestId => {
      if (unavailable) throw queryHttpError(500)
      return succeededChange(requestId)
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()
  const requestId = context.calls.create[0].request_id
  const originalProgress = context.session.view.value.change.progress
  for (let attempt = 0; attempt < 6; attempt += 1) await context.scheduler.runNext()

  assert.equal(context.session.view.value.change.kind, 'confirming')
  assert.match(context.session.view.value.change.reason, /正在核对任务状态/)
  assert.equal(originalProgress.phase, 'ENSURING_AFTER')
  assert.equal(originalProgress.updatedAt, '2026-09-10T00:00:01Z')
  assert.equal(originalProgress.periods.before.status, '分类结果已就绪')
  assert.deepEqual(context.session.view.value.change.progress, originalProgress)
  assert.equal(context.session.view.value.canDetectChange, false)
  await context.session.detectChange()
  assert.equal(context.calls.create.length, 1)
  assert.deepEqual(context.scheduler.delays, [2000, 2000, 4000, 8000, 16000, 30000, 30000])
  assert.equal(context.scheduler.tasks.size, 1)
  assert.equal(JSON.parse(context.storage.getItem('change-analysis:7')).requestId, requestId)
  unavailable = false
  await context.session.refreshChange()
  assert.equal(context.session.view.value.change.kind, 'ready')
  assert.equal(context.scheduler.tasks.size, 0)
  assert.deepEqual(context.calls.get, Array(7).fill(requestId))
  assert.equal(context.calls.create.length, 1)
  assert.equal(context.calls.retry.length, 0)
})

test('成功查到处理中状态后重置连续查询失败次数', async () => {
  const responses = ['error', 'error', 'processing', 'error', 'success']
  const context = setup({
    getImpl: async requestId => {
      const next = responses.shift()
      if (next === 'error') throw queryHttpError(503)
      return next === 'processing' ? processingChange(requestId) : succeededChange(requestId)
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()
  for (let attempt = 0; attempt < 5; attempt += 1) await context.scheduler.runNext()

  assert.equal(context.session.view.value.change.kind, 'ready')
  assert.deepEqual(context.scheduler.delays, [2000, 2000, 4000, 2000, 2000])
})

test('提交回执包含较新进度时，较早的查询回复不会回退阶段或更新时间', async () => {
  const submission = Promise.withResolvers()
  const query = Promise.withResolvers()
  const context = setup({ createImpl: () => submission.promise, getImpl: () => query.promise })
  await selectInputs(context.session)
  const submitting = context.session.detectChange()
  const requestId = context.calls.create[0].request_id
  const querying = context.session.refreshChange()

  submission.resolve({
    ...processingChange(requestId, { phase: 'ENSURING_AFTER', before: 'SUCCEEDED', after: 'PROCESSING' }),
    heartbeat_at: '2026-09-10T00:00:10Z',
  })
  await submitting
  query.resolve(processingChange(requestId, { phase: 'ENSURING_BEFORE', before: 'PROCESSING' }))
  await querying

  const progress = context.session.view.value.change.progress
  assert.equal(progress.phase, 'ENSURING_AFTER')
  assert.equal(progress.updatedAt, '2026-09-10T00:00:10Z')
  assert.equal(context.session.view.value.before.kind, 'prepared')
  assert.equal(context.scheduler.tasks.size, 1)
})

test('任务明确失败即使使用 HTTP 500 也不作为临时查询错误重试', async () => {
  const context = setup({ getImpl: async requestId => {
    const failure = backendFailure({ requestId })
    failure.response.status = 500
    throw failure
  } })
  await selectInputs(context.session)
  await context.session.detectChange()
  await context.scheduler.runNext()

  assert.equal(context.session.view.value.change.kind, 'failed')
  assert.equal(context.session.view.value.change.periods.after.failed, true)
  assert.equal(context.session.view.value.change.periods.after.reason, '模型推理失败')
  assert.equal(context.scheduler.tasks.size, 0)
  assert.equal(JSON.parse(context.storage.getItem('change-analysis:7')).requestId, context.calls.create[0].request_id)
})

test('变化面积异常的查询和重放都说明影响，不暴露服务器诊断', async () => {
  const errorData = {
    status: 'FAILED', error_code: 'CHANGE_RESULT_FAILED', reason_code: 'INVALID_CHANGE_AREA',
    retryable: false, trace_id: 'area-diagnostic',
  }
  const query = setup({
    async getImpl(requestId) {
      throw new AxiosError('Request failed', 'ERR_BAD_RESPONSE', undefined, undefined, {
        status: 500,
        data: { code: 500, message: '服务器出现问题，请联系开发人员', data: { ...errorData, request_id: requestId } },
      })
    },
  })
  const replay = setup({
    async createImpl(payload) {
      return {
        ...processingChange(payload.request_id), status: 'FAILED',
        error_message: '服务器出现问题，请联系开发人员', error_data: errorData,
      }
    },
  })
  await selectInputs(query.session)
  await query.session.detectChange()
  await query.scheduler.runNext()
  await selectInputs(replay.session)
  await replay.session.detectChange()
  for (const context of [query, replay]) {
    const result = context.session.view.value.change
    assert.equal(result.kind, 'failed')
    assert.equal(result.reason, '系统算出的变化面积有误，无法生成面积统计。请联系开发人员。')
    assert.equal(context.scheduler.tasks.size, 0)
  }
})

for (const error of [queryHttpError(401), queryHttpError(403), queryHttpError(422), new Error('invalid response')]) {
  test(`查询遇到 ${error.message} 暂停查询但不声称任务执行失败`, async () => {
    const context = setup({ getImpl: async () => { throw error } })
    await selectInputs(context.session)
    await context.session.detectChange()
    await context.scheduler.runNext()

    assert.equal(context.session.view.value.change.kind, 'query-paused')
    assert.equal(context.scheduler.tasks.size, 0)
    assert.equal(context.storage.values.has('change-analysis:7'), true)
  })
}

test('查询中点击立即查询不会并发请求或让迟到响应覆盖成功结果', async () => {
  const pending = Promise.withResolvers()
  const context = setup({ getImpl: async () => pending.promise })
  await selectInputs(context.session)
  await context.session.detectChange()
  const requestId = context.calls.create[0].request_id
  const polling = context.scheduler.runNext()
  const refreshing = context.session.refreshChange()
  assert.deepEqual(context.calls.get, [requestId])

  pending.resolve(succeededChange(requestId))
  await Promise.all([polling, refreshing])
  assert.equal(context.session.view.value.change.kind, 'ready')
  assert.equal(context.scheduler.tasks.size, 0)
})

test('查询临时失败后重新打开会话仍能查询原任务', async () => {
  const first = setup({ getImpl: async () => { throw queryHttpError(500) } })
  await selectInputs(first.session)
  await first.session.detectChange()
  const requestId = first.calls.create[0].request_id
  await first.scheduler.runNext()
  first.session.destroy()
  assert.equal(first.scheduler.tasks.size, 0)

  const restored = setup({ storage: first.storage })
  await restored.scheduler.runNext()
  assert.deepEqual(restored.calls.get, [requestId])
  assert.equal(restored.session.view.value.change.kind, 'ready')
  assert.equal(restored.calls.create.length, 0)
})

test('切换影像后忽略旧查询的迟到错误，不启动重试也不恢复旧任务', async () => {
  const pending = Promise.withResolvers()
  const context = setup({ getImpl: async () => pending.promise })
  await selectInputs(context.session)
  await context.session.detectChange()
  const polling = context.scheduler.runNext()
  await context.session.selectImage('after', { ...afterImage, id: 3 })
  pending.reject(queryHttpError(500))
  await polling

  assert.equal(context.session.view.value.change.kind, 'idle')
  assert.equal(context.scheduler.tasks.size, 0)
  assert.equal(context.storage.getItem('change-analysis:7'), null)
})

test('失败任务展示逐期原因，重试端点使用新 request_id 后继续自动轮询', async () => {
  let shouldFail = true
  const context = setup({
    createImpl: async payload => processingChange(payload.request_id, {
      before: 'SUCCEEDED', after: 'PROCESSING',
    }),
    getImpl: async requestId => {
      if (shouldFail) throw backendFailure({ requestId })
      return succeededChange(requestId)
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()
  const originalRequestId = context.calls.create[0].request_id
  assert.equal(context.session.view.value.before.kind, 'prepared')
  assert.equal(context.session.view.value.after.kind, 'processing')

  await context.scheduler.runNext()
  assert.equal(context.session.view.value.change.kind, 'failed')
  assert.equal(context.session.view.value.change.retryable, true)
  assert.equal(context.session.view.value.change.periods.after.failed, true)
  assert.equal(context.session.view.value.change.periods.after.reason, '模型推理失败')
  assert.equal(context.session.view.value.before.kind, 'prepared')
  assert.equal(context.session.view.value.before.resultId, 'before-result')
  assert.equal(context.session.view.value.before.identitySha256, 'before-identity')
  assert.equal(context.session.view.value.after.kind, 'failed')

  shouldFail = false
  await context.session.retryChange()
  assert.equal(context.calls.retry.length, 1)
  assert.equal(context.calls.retry[0].requestId, originalRequestId)
  assert.notEqual(context.calls.retry[0].payload.request_id, originalRequestId)
  assert.equal(context.session.view.value.before.kind, 'queued')
  assert.equal(context.session.view.value.after.kind, 'queued')

  await context.scheduler.runNext()
  assert.equal(context.session.view.value.change.kind, 'ready')
})

for (const [name, getImpl] of [
  ['任务编号不符', async () => succeededChange('old-request')],
  ['输入不符', async requestId => ({ ...succeededChange(requestId), inputs: { before_image_id: 1, after_image_id: 3, model_id: 10 } })],
  ['前期成果属于另一影像', async requestId => {
    const result = succeededChange(requestId)
    result.before.source_image_id = 2
    return result
  }],
  ['失败信息属于另一个任务', async () => { throw backendFailure({ requestId: 'old-request' }) }],
  ['失败信息未提供任务编号', async () => { throw backendFailure() }],
]) {
  test(`确认查询发现${name}时暂停，保留原任务供立即查询`, async () => {
    const context = setup({
      createImpl: async () => { throw queryHttpError(504) },
      getImpl,
    })
    await selectInputs(context.session)
    await context.session.detectChange()

    const requestId = context.calls.create[0].request_id
    assert.deepEqual(context.calls.get, [requestId])
    assert.equal(context.session.view.value.change.kind, 'query-paused')
    assert.equal(context.session.view.value.change.requestId, requestId)
    assert.match(context.session.view.value.change.reason, /原任务编号已保留.*立即查询.*不用重新提交/)
    assert.equal(context.session.view.value.lastSuccessfulReport, null)
    assert.deepEqual(context.scheduler.delays, [])
  })
}

test('处理中任务按用户写入 sessionStorage，重新创建同用户会话后继续轮询', async () => {
  const storage = new MemoryStorage()
  const first = setup({ storage, userId: 7 })
  await selectInputs(first.session)
  await first.session.detectChange()
  const requestId = first.calls.create[0].request_id
  first.session.destroy()

  assert.equal(storage.values.has('change-analysis:7'), true)
  assert.equal(storage.values.has('change-analysis:8'), false)

  const otherUser = setup({ storage, userId: 8 })
  assert.equal(otherUser.session.view.value.change.kind, 'idle')

  const restored = setup({ storage, userId: 7 })
  assert.equal(restored.session.view.value.change.kind, 'confirming')
  assert.equal(restored.session.view.value.beforeImage.id, 1)
  assert.equal(restored.session.view.value.afterImage.id, 2)
  await restored.scheduler.runNext()

  assert.deepEqual(restored.calls.get, [requestId])
  assert.equal(restored.session.view.value.change.kind, 'ready')
  assert.equal(JSON.parse(storage.getItem('change-analysis:7')).requestId, requestId)
  otherUser.session.destroy()
})

test('旧个人模型编号碰到同号系统模型时，切换影像也要重新选择模型', async () => {
  const storage = new MemoryStorage()
  const key = 'change-analysis:7'
  const requestId = 'legacy-personal-model'
  storage.setItem(key, JSON.stringify({ requestId, beforeImage, afterImage, modelId: modelA.id }))
  const context = setup({
    storage,
    getImpl: async id => {
      const result = succeededChange(id)
      return { ...result, inputs: { ...result.inputs, model_id: null } }
    },
  })
  assert.equal(context.session.view.value.selectedModelId, null)
  await context.scheduler.runNext()
  assert.deepEqual(context.calls.get, [requestId])
  assert.match(context.session.view.value.change.reason, /变化历史/)
  assert.equal(storage.getItem(key), null)

  await context.session.selectImage('after', { ...afterImage, id: 3 })
  assert.equal(context.session.view.value.canDetectChange, false)
  await context.session.detectChange()
  assert.deepEqual(context.calls.create, [])
  assert.deepEqual(context.calls.retry, [])
})

test('旧格式存储的系统模型任务仅在服务端确认后恢复模型选择', async () => {
  const storage = new MemoryStorage()
  const requestId = 'stored-system-model'
  storage.setItem('change-analysis:7', JSON.stringify({ requestId, beforeImage, afterImage, modelId: modelA.id }))
  const context = setup({ storage })
  assert.equal(context.session.view.value.selectedModelId, null)
  await context.scheduler.runNext()
  assert.deepEqual(context.calls.get, [requestId])
  assert.equal(context.session.view.value.selectedModelId, modelA.id)
  assert.equal(context.session.view.value.change.kind, 'ready')
  assert.deepEqual(context.calls.create, [])
})

test('恢复的系统模型任务失败时，通过原任务回执保持原模型和重试入口', async () => {
  const storage = new MemoryStorage()
  const requestId = 'failed-system-model'
  storage.setItem('change-analysis:7', JSON.stringify({ requestId, beforeImage, afterImage, modelId: modelA.id }))
  const context = setup({
    storage,
    getImpl: async id => { throw backendFailure({ requestId: id, inputs: processingChange(id).inputs }) },
  })
  assert.equal(context.session.view.value.selectedModelId, null)
  await context.scheduler.runNext()
  assert.deepEqual(context.calls.get, [requestId])
  assert.equal(context.session.view.value.selectedModelId, modelA.id)
  assert.equal(context.session.view.value.change.kind, 'failed')
  await context.session.retryChange()
  assert.deepEqual(context.calls.create, [])
  assert.equal(context.calls.retry[0].requestId, requestId)
})

test('保存的原任务查阅会话恢复后只读取，旧结果缺面积也不会自动补算', async () => {
  const requestId = 'opened-original-task'
  const first = setup({ getImpl: async id => processingChange(id) })
  await first.session.resumeChange(requestId, { beforeImage, afterImage, modelId: 10 })
  first.session.destroy()

  const restored = setup({ storage: first.storage })
  await restored.scheduler.runNext()
  assert.equal(restored.session.view.value.change.kind, 'ready')
  assert.deepEqual(restored.calls.get, [requestId])
  assert.deepEqual(restored.calls.create, [])
  assert.deepEqual(restored.calls.retry, [])
  assert.deepEqual(restored.calls.area, [])
  restored.session.destroy()
})

for (const paused of [false, true]) {
  test(`恢复${paused ? '暂停' : '运行中'}任务时，目录缺少原模型仍可查询原编号`, async () => {
    const first = setup({ getImpl: async () => { throw queryHttpError(403) } })
    await selectInputs(first.session)
    await first.session.detectChange()
    const requestId = first.calls.create[0].request_id
    if (paused) await first.scheduler.runNext()
    first.session.destroy()

    const restored = setup({ storage: first.storage, models: [modelB] })
    const view = restored.session.view.value
    assert.deepEqual(view.models.map(model => model.id), [11])
    assert.equal(view.selectedModelId, 10)
    assert.equal(view.beforeImage.id, 1)
    assert.equal(view.afterImage.id, 2)
    assert.equal(view.change.requestId, requestId)
    assert.equal(view.canDetectChange, false)
    await restored.session.detectChange()
    assert.deepEqual(restored.calls.create, [])
    assert.deepEqual(restored.calls.retry, [])
    assert.deepEqual(restored.calls.get, [])

    if (paused) {
      assert.equal(restored.scheduler.tasks.size, 0)
      await restored.session.refreshChange()
    } else {
      await restored.scheduler.runNext()
    }
    assert.deepEqual(restored.calls.get, [requestId])
    assert.equal(restored.session.view.value.change.kind, 'ready')
  })
}

test('切换输入会取消旧轮询、清除恢复记录并忽略迟到结果', async () => {
  const pending = Promise.withResolvers()
  const context = setup({
    getImpl: async () => pending.promise,
  })
  await selectInputs(context.session)
  await context.session.detectChange()
  const polling = context.scheduler.runNext()

  await context.session.selectImage('after', { ...afterImage, id: 3, image_name: '新后期影像' })
  pending.resolve(succeededChange(context.calls.create[0].request_id))
  await polling

  assert.equal(context.session.view.value.change.kind, 'idle')
  assert.equal(context.session.view.value.after.kind, 'empty')
  assert.equal(context.storage.values.has('change-analysis:7'), false)
  assert.equal(context.scheduler.tasks.size, 0)
})

test('目录删除已选影像后原任务仍能完成，但不能用旧影像再次提交', async () => {
  const pending = Promise.withResolvers()
  const { session, scheduler, calls } = setup({ getImpl: () => pending.promise })
  await selectInputs(session)
  await session.detectChange()
  const requestId = calls.create[0].request_id
  const polling = scheduler.runNext()

  session.updateSelectedImage('before', null)
  assert.equal(session.view.value.beforeImage, null)
  assert.equal(session.view.value.afterImage.id, 2)
  pending.resolve(succeededChange(requestId))
  await polling

  assert.equal(session.view.value.change.kind, 'ready')
  assert.equal(session.view.value.change.requestId, requestId)
  assert.equal(session.view.value.canDetectChange, false)
  await session.detectChange()
  assert.equal(calls.create.length, 1)
})

test('切换模型后，旧模型迟到的结果不会覆盖新模型的成功结果', async () => {
  const pending = Promise.withResolvers()
  const context = setup({
    createImpl: async payload => payload.model_id === 10
      ? processingChange(payload.request_id)
      : { ...succeededChange(payload.request_id), inputs: payload, result_id: 151 },
    getImpl: async () => pending.promise,
  })
  await selectInputs(context.session)
  await context.session.detectChange()
  const originalRequestId = context.calls.create[0].request_id
  const polling = context.scheduler.runNext()

  await context.session.selectModel(11)
  await context.session.detectChange()
  const newRequestId = context.calls.create[1].request_id
  assert.notEqual(newRequestId, originalRequestId)
  pending.resolve(succeededChange(originalRequestId))
  await polling

  const view = context.session.view.value
  assert.equal(view.selectedModelId, 11)
  assert.equal(view.change.kind, 'ready')
  assert.equal(view.change.requestId, newRequestId)
  assert.equal(view.lastSuccessfulReport.changeResultId, 151)
  assert.deepEqual(context.calls.get, [originalRequestId])
  assert.equal(context.scheduler.tasks.size, 0)
})

test('面积统计失败可单期重试', async () => {
  let failArea = true
  const context = setup({
    createImpl: async payload => succeededChange(payload.request_id),
    areaImpl: async (resultId, identitySha256) => {
      if (failArea && resultId === 'before-result') throw new Error('面积统计失败')
      return {
        result_id: resultId,
        identity_sha256: identitySha256,
        area_status: 'SUCCEEDED',
        class_area_m2: [1, 2, 3, 4, 5, 6],
        area_completed_at: '2026-09-10T00:00:06Z',
        area_failure_detail: null,
      }
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()

  assert.equal(context.session.view.value.before.kind, 'area-failed')
  assert.equal(context.session.view.value.before.reason, '暂时无法显示这期的面积，请点“重试面积统计”，无需重新检测')
  assert.equal(context.session.view.value.after.kind, 'ready')
  failArea = false
  await context.session.retryAreas('before')
  assert.equal(context.session.view.value.before.kind, 'ready')

  assert.equal(context.calls.area.length, 3)
})

test('面积接口的专用系统故障说明保留分类图，无需重新检测', async () => {
  const reason = '分类图已保存，面积统计失败。无需重新识别，请联系开发人员'
  const context = setup({
    createImpl: async payload => succeededChange(payload.request_id),
    areaImpl: async () => {
      throw new AxiosError('Request failed with status code 500', 'ERR_BAD_RESPONSE', undefined, undefined, {
        status: 500,
        data: { code: 500, message: reason, data: {
          error_code: 'INTERNAL_ERROR', reason_code: 'CLASSIFICATION_AREA_INTERNAL_ERROR', status: 'SUCCEEDED',
        } },
      })
    },
  })
  await selectInputs(context.session)
  await context.session.detectChange()

  assert.equal(context.session.view.value.change.kind, 'ready')
  const period = context.session.view.value.before
  assert.equal(period.kind, 'area-failed')
  assert.equal(period.reason, `${reason}。`)
})

test('成功结果在切换表单选择后保留稳定报告身份', async () => {
  const context = setup({ createImpl: async payload => succeededChange(payload.request_id) })
  await selectInputs(context.session)
  await context.session.detectChange()

  const report = context.session.view.value.lastSuccessfulReport
  assert.equal(report.changeResultId, 150)
  assert.equal(report.beforeImageName, '变化前影像')
  assert.equal(report.afterImageName, '变化后影像')

  await context.session.selectImage('after', { ...afterImage, id: 3, image_name: '新的后期影像' })
  assert.deepEqual(context.session.view.value.lastSuccessfulReport, report)
})
