import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

globalThis.window = { location: { origin: 'http://localhost' } }

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true },
})

const { createIdentificationSession } = await server.ssrLoadModule(
  '/src/views/identification/identificationSession.ts',
)

test.after(async () => {
  await server.close()
})

const image = {
  id: 1,
  image_name: '河流影像',
  resolution: 10,
  capture_date: null,
  satellite: '高分一号',
  image_type: '多光谱',
  region_code: '330100',
  img_path: null,
  bbox: [100, 30, 102, 31],
  layer_name: 'river',
  wms_url: 'http://localhost/geoserver/wms',
  shp_path: null,
  dbf_path: null,
  prj_path: null,
  upload_time: null,
}

const models = [
  {
    id: 10,
    model_name: '地物模型 A',
    model_type: 'semantic_segmentation',
    framework: 'PyTorch',
    weight: 'a.pth',
    model_file: 'a.py',
    description: null,
    update_date: null,
  },
  {
    id: 11,
    model_name: '地物模型 B',
    model_type: 'semantic_segmentation',
    framework: 'PyTorch',
    weight: 'b.pth',
    model_file: 'b.py',
    description: null,
    update_date: null,
  },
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

function fakeMap() {
  const layers = []
  return {
    layers,
    addLayer(layer) {
      layers.push(layer)
    },
    removeLayer(layer) {
      const index = layers.indexOf(layer)
      if (index >= 0) layers.splice(index, 1)
    },
    getView() {
      return {
        fit() {},
        getCenter() { return [100, 30] },
        getZoom() { return 8 },
        getProjection() { return 'EPSG:3857' },
      }
    },
  }
}

function setup() {
  const calls = []
  let modelParams
  let segmentImpl = async payload => ({ image: `result-${payload.model_id}`, bbox: payload.bbox })
  const session = createIdentificationSession({
    queryImages: async () => ({
      items: [image],
      total: 1,
      page: 1,
      pageSize: 100,
      totalPages: 1,
    }),
    getModelList: async params => {
      modelParams = params
      return {
        items: [
          ...models,
          {
            id: 12,
            model_name: '变化模型',
            model_type: 'change_detection',
            framework: 'PyTorch',
            weight: 'change.pth',
            model_file: 'change.py',
            description: null,
            update_date: null,
          },
          {
            id: 13,
            model_name: '暂不支持的 ONNX 地物模型',
            model_type: 'semantic_segmentation',
            framework: 'PyTorch',
            weight: 'land.onnx',
            model_file: 'land.py',
            description: null,
            update_date: null,
          },
        ],
        total: models.length + 2,
        page: 1,
        pageSize: 100,
      }
    },
    segmentImage: payload => {
      calls.push(payload)
      return segmentImpl(payload)
    },
  })
  return {
    session,
    calls,
    getModelParams() {
      return modelParams
    },
    setSegmentImpl(nextImpl) {
      segmentImpl = nextImpl
    },
  }
}

async function readySession() {
  const context = setup()
  await context.session.loadCatalogs()
  const map = fakeMap()
  context.session.attachMap(map)
  context.session.selectImage(1)
  context.session.selectModel(10)
  context.map = map
  return context
}

test('识别会话要求先选择影像和模型', async () => {
  const context = setup()
  const { session } = context
  await session.loadCatalogs()

  assert.equal(session.view.value.selectedImageId, null)
  assert.equal(session.view.value.selectedModelId, null)
  assert.deepEqual(session.view.value.checkedLegends, [
    'buildingStructure',
    'water',
    'planting',
    'forest',
    'road',
  ])
  assert.deepEqual(session.view.value.models.map(model => model.id), [10, 11])
  assert.deepEqual(context.getModelParams(), {
    page: 1,
    pageSize: 100,
    modelType: 'semantic_segmentation',
    framework: 'PyTorch',
  })
  await assert.rejects(session.identify(), /影像/)
  session.selectImage(1)
  await assert.rejects(session.identify(), /模型/)
})

test('会话公开 payload 携带 model_id、类别且排除其他', async () => {
  const { session, calls } = await readySession()
  session.setCheckedLegends(['water', 'other', 'road'])

  await session.identify()

  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], {
    image_id: 1,
    model_id: 10,
    bbox: '100,30,102,31',
    width: 1024,
    height: 512,
    srs: 'EPSG:4326',
    classes: [1, 3],
  })
})

test('会话公开当前 bbox 和按比例计算的推理尺寸', async () => {
  const { session, calls } = await readySession()

  await session.identify()
  assert.equal(calls[0].bbox, '100,30,102,31')
  assert.equal(calls[0].width, 1024)
  assert.equal(calls[0].height, 512)
})

test('选择变化会使在途识别失效且不会写入过期结果', async () => {
  const context = await readySession()
  const pending = deferred()
  context.setSegmentImpl(() => pending.promise)

  const firstRun = context.session.identify()
  context.session.selectModel(11)
  pending.resolve({ image: 'stale-result', bbox: '100,30,102,31' })

  assert.equal(await firstRun, null)
  assert.equal(context.session.view.value.hasResult, false)
  assert.equal(context.session.state.value.kind, 'ready')
})

test('切换影像、模型或类别会清除结果且不会自动重跑', async () => {
  const context = await readySession()
  const { session, calls } = context
  await session.identify()
  assert.equal(session.view.value.hasResult, true)
  assert.equal(calls.length, 1)

  const resultLayer = context.map.layers[1]
  session.setResultOpacity(0.35)
  assert.equal(resultLayer.getOpacity(), 0.35)
  assert.equal(calls.length, 1)

  session.selectImage(1)
  assert.equal(session.view.value.hasResult, false)
  assert.equal(calls.length, 1)

  session.selectModel(11)
  assert.equal(session.view.value.hasResult, false)
  assert.equal(calls.length, 1)

  await session.identify()
  session.setCheckedLegends(['forest'])
  assert.equal(session.view.value.hasResult, false)
  assert.equal(calls.length, 2)
})

test('销毁会话会移除图层并使在途结果失效', async () => {
  const context = await readySession()
  await context.session.identify()
  assert.equal(context.map.layers.length, 2)

  const pending = deferred()
  context.setSegmentImpl(() => pending.promise)
  const run = context.session.identify()
  context.session.destroy()
  pending.resolve({ image: 'late-result', bbox: '100,30,102,31' })

  assert.equal(await run, null)
  assert.equal(context.map.layers.length, 0)
  assert.equal(context.session.state.value.kind, 'destroyed')
  await assert.rejects(context.session.identify(), /销毁/)
})
