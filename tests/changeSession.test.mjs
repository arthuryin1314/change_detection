import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true },
})

const { createChangeSession } = await server.ssrLoadModule(
  '/src/views/change/changeSession.ts',
)

test.after(async () => {
  await server.close()
})

const modelA = {
  id: 10,
  model_name: '地物模型 A',
  model_type: 'semantic_segmentation',
  framework: 'PyTorch',
  weight: 'a.pth',
  model_file: 'a.py',
  description: null,
  update_date: null,
}
const modelB = { ...modelA, id: 11, model_name: '地物模型 B', weight: 'b.pth' }

const beforeImage = {
  id: 1,
  image_name: '变化前影像',
  resolution: 10,
  capture_date: '2026-01-01',
  satellite: '高分一号',
  image_type: '多光谱',
  region_code: '330100',
  img_path: null,
  bbox: [100, 30, 102, 31],
  layer_name: 'before',
  wms_url: 'http://localhost/geoserver/wms',
  shp_path: null,
  dbf_path: null,
  prj_path: null,
  upload_time: null,
}
const afterImage = { ...beforeImage, id: 2, image_name: '变化后影像', layer_name: 'after' }

const classes = [
  { id: 0, name: '其他／背景' },
  { id: 1, name: '水系' },
  { id: 2, name: '林地' },
  { id: 3, name: '道路' },
  { id: 4, name: '种植土地' },
  { id: 5, name: '房屋建筑' },
]

function deferred() {
  let resolve
  let reject
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise
    reject = rejectPromise
  })
  return { promise, resolve, reject }
}

function resolvedResult(imageId, modelId, overrides = {}) {
  return {
    status: 'SUCCEEDED',
    result: {
      result_id: `result-${imageId}-${modelId}`,
      status: 'SUCCEEDED',
      source_image_id: imageId,
      source_model_id: modelId,
      identity_sha256: `${imageId}-${modelId}-identity`,
      classes,
      failure_detail: null,
      area_status: 'SUCCEEDED',
      class_area_m2: [10_000, 20_000, 30_000, 40_000, 50_000, 60_000],
      area_completed_at: '2026-09-08T00:00:00Z',
      area_failure_detail: null,
      ...overrides,
    },
  }
}

function succeededChange(payload) {
  const matrix = Array.from({ length: 6 }, (_, row) => (
    Array.from({ length: 6 }, (_, column) => row === column ? 10_000 : 0)
  ))
  return {
    request_id: payload.request_id,
    status: 'SUCCEEDED',
    started_at: '2026-09-09T00:00:00Z',
    heartbeat_at: '2026-09-09T00:00:01Z',
    completed_at: '2026-09-09T00:00:01Z',
    calculated_at: '2026-09-09T00:00:01Z',
    classes,
    before: {
      result_id: payload.before_result_id,
      identity_sha256: payload.before_identity_sha256,
    },
    after: {
      result_id: payload.after_result_id,
      identity_sha256: payload.after_identity_sha256,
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
    before_window: [0, 0, 6, 1],
    after_window: [0, 0, 6, 1],
  }
}

function setup(resolveImpl = async (imageId, modelId) => resolvedResult(imageId, modelId)) {
  const resolveCalls = []
  const areaCalls = []
  const changeCalls = []
  let modelParams
  const session = createChangeSession({
    getModelList: async params => {
      modelParams = params
      return { items: [modelA, modelB], total: 2, page: 1, pageSize: 100 }
    },
    resolveIdentificationResult: (imageId, modelId) => {
      resolveCalls.push({ imageId, modelId })
      return resolveImpl(imageId, modelId)
    },
    calculateIdentificationResultAreas: async (resultId, identitySha256) => {
      areaCalls.push({ resultId, identitySha256 })
      return {
        result_id: resultId,
        identity_sha256: identitySha256,
        area_status: 'SUCCEEDED',
        class_area_m2: [1, 2, 3, 4, 5, 6],
        area_completed_at: '2026-09-08T00:00:00Z',
        area_failure_detail: null,
      }
    },
    createChangeResult: async payload => {
      changeCalls.push(payload)
      return succeededChange(payload)
    },
    getChangeResult: async requestId => succeededChange({
      request_id: requestId,
      before_result_id: 'result-1-10',
      before_identity_sha256: '1-10-identity',
      after_result_id: 'result-2-10',
      after_identity_sha256: '2-10-identity',
    }),
  })
  return { session, resolveCalls, areaCalls, changeCalls, getModelParams: () => modelParams }
}

test('默认公顷并用一个语义分割 PyTorch 模型供前后两侧共享', async () => {
  const context = setup()
  await context.session.loadModels()

  assert.equal(context.session.view.value.unit, 'ha')
  assert.deepEqual(context.session.view.value.models.map(model => model.id), [10, 11])
  assert.deepEqual(context.getModelParams(), {
    page: 1,
    pageSize: 100,
    modelType: 'semantic_segmentation',
    framework: 'PyTorch',
  })

  await context.session.selectModel(10)
  await Promise.all([
    context.session.selectImage('before', beforeImage),
    context.session.selectImage('after', afterImage),
  ])

  assert.equal(context.session.view.value.before.kind, 'ready')
  assert.equal(context.session.view.value.after.kind, 'ready')
  assert.deepEqual(context.resolveCalls, [
    { imageId: 1, modelId: 10 },
    { imageId: 2, modelId: 10 },
  ])
})

test('切换模型立即清除两侧旧面积并按新身份重新解析', async () => {
  const pending = []
  const context = setup((imageId, modelId) => {
    const call = deferred()
    pending.push({ imageId, modelId, call })
    return call.promise
  })
  await context.session.loadModels()
  await context.session.selectModel(10)
  const firstBefore = context.session.selectImage('before', beforeImage)
  const firstAfter = context.session.selectImage('after', afterImage)
  pending[0].call.resolve(resolvedResult(1, 10))
  pending[1].call.resolve(resolvedResult(2, 10))
  await Promise.all([firstBefore, firstAfter])

  const changingModel = context.session.selectModel(11)
  assert.equal(context.session.view.value.before.kind, 'resolving')
  assert.equal(context.session.view.value.after.kind, 'resolving')
  assert.equal('classAreaM2' in context.session.view.value.before, false)
  assert.equal('classAreaM2' in context.session.view.value.after, false)
  pending[2].call.resolve(resolvedResult(1, 11))
  pending[3].call.resolve(resolvedResult(2, 11))
  await changingModel

  assert.equal(context.session.view.value.before.modelId, 11)
  assert.equal(context.session.view.value.after.modelId, 11)
})

test('影像切换忽略迟到响应且只接受当前影像和模型的结果身份', async () => {
  const first = deferred()
  const second = deferred()
  const context = setup(imageId => imageId === 1 ? first.promise : second.promise)
  await context.session.loadModels()
  await context.session.selectModel(10)

  const oldSelection = context.session.selectImage('before', beforeImage)
  const newSelection = context.session.selectImage('before', afterImage)
  second.resolve(resolvedResult(2, 10))
  await newSelection
  first.resolve(resolvedResult(1, 10))
  await oldSelection

  assert.equal(context.session.view.value.before.kind, 'ready')
  assert.equal(context.session.view.value.before.image.id, 2)
  assert.equal(context.session.view.value.before.resultId, 'result-2-10')

  const mismatched = setup(async () => resolvedResult(1, 11))
  await mismatched.session.loadModels()
  await mismatched.session.selectModel(10)
  await mismatched.session.selectImage('before', beforeImage)
  assert.equal(mismatched.session.view.value.before.kind, 'unavailable')
})

test('区分缺失、处理中、失败和文件不可用的匹配状态', async () => {
  const states = [
    { status: 'MISSING' },
    { status: 'PROCESSING' },
    { status: 'FAILED', failure_detail: '模型推理失败' },
    { status: 'UNAVAILABLE' },
  ]
  const context = setup(async () => states.shift())
  await context.session.loadModels()
  await context.session.selectModel(10)

  for (const expected of ['missing', 'processing', 'failed', 'unavailable']) {
    await context.session.selectImage('before', beforeImage)
    assert.equal(context.session.view.value.before.kind, expected)
  }
})

test('仅缺面积时单独统计并保留结果标识和原始平方米', async () => {
  const context = setup(async (imageId, modelId) => resolvedResult(imageId, modelId, {
    area_status: 'NOT_COMPUTED',
    class_area_m2: null,
    area_completed_at: null,
  }))
  await context.session.loadModels()
  await context.session.selectModel(10)
  await context.session.selectImage('before', beforeImage)

  assert.deepEqual(context.areaCalls, [{
    resultId: 'result-1-10',
    identitySha256: '1-10-identity',
  }])
  assert.equal(context.session.view.value.before.kind, 'ready')
  assert.equal(context.session.view.value.before.identitySha256, '1-10-identity')
  assert.deepEqual(context.session.view.value.before.classAreaM2, [1, 2, 3, 4, 5, 6])
})

test('面积统计失败可重试，切换显示单位不会重新查询或统计', async () => {
  let shouldFail = true
  const resolveCalls = []
  const areaCalls = []
  const session = createChangeSession({
    getModelList: async () => ({ items: [modelA], total: 1, page: 1, pageSize: 100 }),
    resolveIdentificationResult: async (imageId, modelId) => {
      resolveCalls.push({ imageId, modelId })
      return resolvedResult(imageId, modelId, {
        area_status: 'NOT_COMPUTED',
        class_area_m2: null,
        area_completed_at: null,
      })
    },
    calculateIdentificationResultAreas: async (resultId, identitySha256) => {
      areaCalls.push({ resultId, identitySha256 })
      if (shouldFail) throw new Error('面积统计失败')
      return {
        result_id: resultId,
        identity_sha256: identitySha256,
        area_status: 'SUCCEEDED',
        class_area_m2: [1, 2, 3, 4, 5, 6],
        area_completed_at: '2026-09-08T00:00:00Z',
        area_failure_detail: null,
      }
    },
  })
  await session.loadModels()
  await session.selectModel(10)
  await session.selectImage('before', beforeImage)
  assert.equal(session.view.value.before.kind, 'area-failed')

  shouldFail = false
  await session.retryAreas('before')
  assert.equal(session.view.value.before.kind, 'ready')

  session.setUnit('m2')
  session.setUnit('km2')
  assert.equal(session.view.value.unit, 'km2')
  assert.equal(resolveCalls.length, 1)
  assert.deepEqual(areaCalls, [
    { resultId: 'result-1-10', identitySha256: '1-10-identity' },
    { resultId: 'result-1-10', identitySha256: '1-10-identity' },
  ])
})


test('面积响应必须与解析所得结果标识和完整身份一致', async () => {
  const resolution = resolvedResult(1, 10, {
    area_status: 'NOT_COMPUTED',
    class_area_m2: null,
    area_completed_at: null,
  })
  const session = createChangeSession({
    getModelList: async () => ({ items: [modelA], total: 1, page: 1, pageSize: 100 }),
    resolveIdentificationResult: async () => resolution,
    calculateIdentificationResultAreas: async resultId => ({
      result_id: resultId,
      identity_sha256: 'stale-identity',
      area_status: 'SUCCEEDED',
      class_area_m2: [1, 2, 3, 4, 5, 6],
      area_completed_at: '2026-09-08T00:00:00Z',
      area_failure_detail: null,
    }),
  })

  await session.loadModels()
  await session.selectModel(10)
  await session.selectImage('before', beforeImage)

  assert.equal(session.view.value.before.kind, 'area-failed')
  assert.equal(
    session.view.value.before.reason,
    '面积统计结果与当前识别结果不一致',
  )
})

test('静默面积请求失败时显示后端返回的具体原因', async () => {
  const resolution = resolvedResult(1, 10, {
    area_status: 'NOT_COMPUTED',
    class_area_m2: null,
    area_completed_at: null,
  })
  const session = createChangeSession({
    getModelList: async () => ({ items: [modelA], total: 1, page: 1, pageSize: 100 }),
    resolveIdentificationResult: async () => resolution,
    calculateIdentificationResultAreas: async () => {
      throw {
        isAxiosError: true,
        message: 'Request failed with status code 422',
        response: { data: { detail: '有效掩膜损坏' } },
      }
    },
  })

  await session.loadModels()
  await session.selectModel(10)
  await session.selectImage('before', beforeImage)

  assert.equal(session.view.value.before.kind, 'area-failed')
  assert.equal(session.view.value.before.reason, '有效掩膜损坏')
})


test('两期身份可用时检测并保存 6x6 平方米矩阵', async () => {
  const context = setup()
  await context.session.loadModels()
  await context.session.selectModel(10)
  await Promise.all([
    context.session.selectImage('before', beforeImage),
    context.session.selectImage('after', afterImage),
  ])

  await context.session.detectChange()

  assert.equal(context.changeCalls.length, 1)
  assert.deepEqual(
    {
      ...context.changeCalls[0],
      request_id: '<uuid>',
    },
    {
      request_id: '<uuid>',
      before_image_id: 1,
      after_image_id: 2,
      model_id: 10,
      before_result_id: 'result-1-10',
      before_identity_sha256: '1-10-identity',
      after_result_id: 'result-2-10',
      after_identity_sha256: '2-10-identity',
    },
  )
  assert.equal(context.session.view.value.change.kind, 'ready')
  assert.equal(context.session.view.value.change.result.matrix_m2.length, 6)
})

test('面积统计仍在进行时可按完整分类身份执行检测', async () => {
  const areaPending = deferred()
  const changeCalls = []
  const session = createChangeSession({
    getModelList: async () => ({ items: [modelA], total: 1, page: 1, pageSize: 100 }),
    resolveIdentificationResult: async (imageId, modelId) => resolvedResult(imageId, modelId, {
      area_status: 'NOT_COMPUTED',
      class_area_m2: null,
      area_completed_at: null,
    }),
    calculateIdentificationResultAreas: async () => areaPending.promise,
    createChangeResult: async payload => {
      changeCalls.push(payload)
      return succeededChange(payload)
    },
    getChangeResult: async () => { throw new Error('unexpected GET') },
  })
  await session.loadModels()
  await session.selectModel(10)
  const selectingBefore = session.selectImage('before', beforeImage)
  const selectingAfter = session.selectImage('after', afterImage)
  await new Promise(resolve => setTimeout(resolve, 0))

  assert.equal(session.view.value.before.kind, 'calculating')
  assert.equal(session.view.value.after.kind, 'calculating')
  await session.detectChange()
  assert.equal(changeCalls.length, 1)

  areaPending.resolve({
    result_id: 'unused',
    identity_sha256: 'unused',
    area_status: 'SUCCEEDED',
    class_area_m2: [1, 2, 3, 4, 5, 6],
    area_completed_at: '2026-09-09T00:00:00Z',
    area_failure_detail: null,
  })
  await Promise.all([selectingBefore, selectingAfter])
})

test('POST 网络超时后按同一请求标识查询，不宣告计算失败', async () => {
  let payload
  let getResult = {
    request_id: 'pending',
    status: 'PROCESSING',
    started_at: '2026-09-09T00:00:00Z',
    heartbeat_at: '2026-09-09T00:00:01Z',
    completed_at: null,
  }
  const session = createChangeSession({
    getModelList: async () => ({ items: [modelA], total: 1, page: 1, pageSize: 100 }),
    resolveIdentificationResult: async (imageId, modelId) => resolvedResult(imageId, modelId),
    calculateIdentificationResultAreas: async () => { throw new Error('unexpected areas') },
    createChangeResult: async value => {
      payload = value
      throw { isAxiosError: true, code: 'ECONNABORTED', message: 'timeout' }
    },
    getChangeResult: async requestId => ({ ...getResult, request_id: requestId }),
  })
  await session.loadModels()
  await session.selectModel(10)
  await Promise.all([
    session.selectImage('before', beforeImage),
    session.selectImage('after', afterImage),
  ])

  await session.detectChange()
  assert.equal(session.view.value.change.kind, 'confirming')
  assert.equal(session.view.value.change.requestId, payload.request_id)

  getResult = succeededChange(payload)
  await session.refreshChange()
  assert.equal(session.view.value.change.kind, 'ready')
})

test('解析刷新期间挂起矩阵，身份相同后才展示', async () => {
  const refreshResolution = deferred()
  const changeResponse = deferred()
  let resolveCount = 0
  const session = createChangeSession({
    getModelList: async () => ({ items: [modelA], total: 1, page: 1, pageSize: 100 }),
    resolveIdentificationResult: async (imageId, modelId) => {
      resolveCount += 1
      if (imageId === 1 && resolveCount > 2) return refreshResolution.promise
      return resolvedResult(imageId, modelId)
    },
    calculateIdentificationResultAreas: async () => { throw new Error('unexpected areas') },
    createChangeResult: async () => changeResponse.promise,
    getChangeResult: async () => { throw new Error('unexpected GET') },
  })
  await session.loadModels()
  await session.selectModel(10)
  await Promise.all([
    session.selectImage('before', beforeImage),
    session.selectImage('after', afterImage),
  ])
  const detecting = session.detectChange()
  const refreshing = session.refresh('before')
  const payload = {
    request_id: session.view.value.change.requestId,
    before_result_id: 'result-1-10',
    before_identity_sha256: '1-10-identity',
    after_result_id: 'result-2-10',
    after_identity_sha256: '2-10-identity',
  }
  changeResponse.resolve(succeededChange(payload))
  await detecting
  assert.equal(session.view.value.change.kind, 'calculating')

  refreshResolution.resolve(resolvedResult(1, 10))
  await refreshing
  assert.equal(session.view.value.change.kind, 'ready')

})

test('解析刷新发现身份变化时丢弃现有矩阵', async () => {
  let beforeIdentity = '1-10-identity'
  const context = setup(async (imageId, modelId) => {
    const resolution = resolvedResult(imageId, modelId)
    if (imageId === 1) resolution.result.identity_sha256 = beforeIdentity
    return resolution
  })
  await context.session.loadModels()
  await context.session.selectModel(10)
  await Promise.all([
    context.session.selectImage('before', beforeImage),
    context.session.selectImage('after', afterImage),
  ])
  await context.session.detectChange()
  assert.equal(context.session.view.value.change.kind, 'ready')

  beforeIdentity = 'new-before-identity'
  await context.session.refresh('before')

  assert.equal(context.session.view.value.change.kind, 'idle')
})

test('销毁会话后丢弃迟到的矩阵响应', async () => {
  const pending = deferred()
  const context = setup()
  context.session = createChangeSession({
    getModelList: async () => ({ items: [modelA], total: 1, page: 1, pageSize: 100 }),
    resolveIdentificationResult: async (imageId, modelId) => resolvedResult(imageId, modelId),
    calculateIdentificationResultAreas: async () => { throw new Error('unexpected areas') },
    createChangeResult: async () => pending.promise,
    getChangeResult: async () => { throw new Error('unexpected GET') },
  })
  await context.session.loadModels()
  await context.session.selectModel(10)
  await Promise.all([
    context.session.selectImage('before', beforeImage),
    context.session.selectImage('after', afterImage),
  ])
  const detecting = context.session.detectChange()
  const requestId = context.session.view.value.change.requestId
  context.session.destroy()
  pending.resolve(succeededChange({
    request_id: requestId,
    before_result_id: 'result-1-10',
    before_identity_sha256: '1-10-identity',
    after_result_id: 'result-2-10',
    after_identity_sha256: '2-10-identity',
  }))
  await detecting

  assert.equal(context.session.view.value.change.kind, 'idle')
})


test('POST 超时后的首次 GET 为 404 时仍保留待确认状态', async () => {
  let requestId
  const session = createChangeSession({
    getModelList: async () => ({ items: [modelA], total: 1, page: 1, pageSize: 100 }),
    resolveIdentificationResult: async (imageId, modelId) => resolvedResult(imageId, modelId),
    calculateIdentificationResultAreas: async () => { throw new Error('unexpected areas') },
    createChangeResult: async payload => {
      requestId = payload.request_id
      throw { isAxiosError: true, code: 'ECONNABORTED', message: 'timeout' }
    },
    getChangeResult: async () => {
      throw {
        isAxiosError: true,
        message: 'Request failed with status code 404',
        response: { status: 404, data: { detail: '变化分析结果不存在' } },
      }
    },
  })
  await session.loadModels()
  await session.selectModel(10)
  await Promise.all([
    session.selectImage('before', beforeImage),
    session.selectImage('after', afterImage),
  ])

  await session.detectChange()

  assert.equal(session.view.value.change.kind, 'confirming')
  assert.equal(session.view.value.change.requestId, requestId)
})


test('矩阵成功响应遇单期刷新失败时仍结束计算状态', async () => {
  const refreshResolution = deferred()
  const changeResponse = deferred()
  let resolveCount = 0
  const session = createChangeSession({
    getModelList: async () => ({ items: [modelA], total: 1, page: 1, pageSize: 100 }),
    resolveIdentificationResult: async (imageId, modelId) => {
      resolveCount += 1
      if (imageId === 1 && resolveCount > 2) return refreshResolution.promise
      return resolvedResult(imageId, modelId)
    },
    calculateIdentificationResultAreas: async () => { throw new Error('unexpected areas') },
    createChangeResult: async () => changeResponse.promise,
    getChangeResult: async () => { throw new Error('unexpected GET') },
  })
  await session.loadModels()
  await session.selectModel(10)
  await Promise.all([
    session.selectImage('before', beforeImage),
    session.selectImage('after', afterImage),
  ])

  const detecting = session.detectChange()
  const refreshing = session.refresh('before')
  const payload = {
    request_id: session.view.value.change.requestId,
    before_result_id: 'result-1-10',
    before_identity_sha256: '1-10-identity',
    after_result_id: 'result-2-10',
    after_identity_sha256: '2-10-identity',
  }
  changeResponse.resolve(succeededChange(payload))
  await detecting
  assert.equal(session.view.value.change.kind, 'calculating')

  refreshResolution.reject(new Error('刷新失败'))
  await refreshing

  assert.equal(session.view.value.before.kind, 'failed')
  assert.equal(session.view.value.change.kind, 'ready')
})
