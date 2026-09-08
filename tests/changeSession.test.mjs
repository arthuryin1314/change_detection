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

function setup(resolveImpl = async (imageId, modelId) => resolvedResult(imageId, modelId)) {
  const resolveCalls = []
  const areaCalls = []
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
  })
  return { session, resolveCalls, areaCalls, getModelParams: () => modelParams }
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
