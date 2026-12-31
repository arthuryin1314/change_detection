import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AxiosError } from 'axios'
import { get as getProjection, transform } from 'ol/proj.js'
import ReprojImage from 'ol/reproj/Image.js'
import ImageState from 'ol/ImageState.js'
import { pngFile } from '../support/responseFile.mjs'
import { createTestServer } from '../support/vite.mjs'

globalThis.window = { location: { origin: 'http://localhost' } }

const server = await createTestServer()

const { createIdentificationSession } = await server.ssrLoadModule(
  '/src/views/identification/detection/identificationSession.ts',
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
  upload_time: null,
}

const models = [
  {
    id: 10,
    model_name: '地物模型 A',
    model_type: 'land-cover',
    business_capabilities: ['land-cover'],
    production_version_id: 1,
    version: { id: 1, status: 'AVAILABLE', version: 'v1' },
    description: null,
  },
  {
    id: 11,
    model_name: '地物模型 B',
    model_type: 'land-cover',
    business_capabilities: ['land-cover'],
    production_version_id: 2,
    version: { id: 2, status: 'AVAILABLE', version: 'v2' },
    description: null,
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
  const fits = []
  return {
    layers,
    fits,
    addLayer(layer) {
      layers.push(layer)
    },
    removeLayer(layer) {
      const index = layers.indexOf(layer)
      if (index >= 0) layers.splice(index, 1)
    },
    getView() {
      return {
        fit(extent) { fits.push(extent) },
        cancelAnimations() {},
        getCenter() { return [100, 30] },
        getZoom() { return 8 },
        getProjection() { return 'EPSG:3857' },
      }
    },
  }
}

function setup(imageRecord = image, requestMap = async () => assert.fail('本测试未启动地图请求'), recovery = {}) {
  const createCalls = []
  const statusCalls = []
  const renderCalls = []
  const revokedUrls = []
  let createImpl = async () => ({ result_id: 'result-1', status: statuses[0] instanceof Error ? 'PROCESSING' : statuses[0] })
  let renderImpl = async () => new Blob(['png'], { type: 'image/png' })
  let statuses = ['SUCCEEDED']
  let objectUrlSequence = 0
  let pollCount = 0
  let now = 0
  let waitImpl = async () => {}
  const acceptedResults = new Map()
  async function getResult(resultId) {
    statusCalls.push(resultId)
    const status = statuses.length === 1 ? statuses[0] : statuses.shift()
    if (status instanceof Error) throw status
    return {
      result_id: resultId,
      status,
      failure_detail: status === 'FAILED' ? '模型推理失败' : null,
    }
  }
  const session = createIdentificationSession({
    getImageMap: requestMap,
    queryImages: async () => ({
      items: [imageRecord],
      total: 1,
      page: 1,
      pageSize: 100,
      totalPages: 1,
    }),
    modelCatalog: recovery.modelCatalog ?? (() => ({ models, status: 'ready' })),
    getIdentificationRequest: recovery.getIdentificationRequest ?? (async requestId => ({
      request_id: requestId, ...await getResult(acceptedResults.get(requestId)),
    })),
    getImageDetails: recovery.getImageDetails,
    retryIdentificationResult: recovery.retryIdentificationResult,
    createIdentificationResult: async payload => {
      createCalls.push(payload)
      const accepted = await createImpl(payload)
      acceptedResults.set(payload.request_id, accepted.result_id)
      return { request_id: payload.request_id, ...accepted }
    },
    getIdentificationResult: getResult,
    renderIdentificationResult: async (resultId, params, signal) => {
      renderCalls.push({ resultId, params })
      return renderImpl(resultId, params, signal)
    },
  }, {
    waitForPoll: async () => { pollCount += 1; await waitImpl(); now += 1000 },
    now: () => now,
    createObjectUrl: () => `blob:result-${++objectUrlSequence}`,
    revokeObjectUrl: url => revokedUrls.push(url),
  })
  return {
    session,
    createCalls,
    statusCalls,
    renderCalls,
    revokedUrls,
    getPollCount() {
      return pollCount
    },
    setCreateImpl(nextImpl) {
      createImpl = nextImpl
    },
    setRenderImpl(nextImpl) {
      renderImpl = nextImpl
    },
    setWaitImpl(nextImpl) {
      waitImpl = nextImpl
    },
    setStatuses(nextStatuses) {
      statuses = [...nextStatuses]
    },
  }
}

async function readySession(imageRecord = image, requestMap, recovery) {
  const context = setup(imageRecord, requestMap, recovery)
  await context.session.loadImages()
  const map = fakeMap()
  context.session.attachMap(map)
  context.session.selectImage(1)
  context.session.selectModel(10)
  context.map = map
  return context
}

test('后端明确允许时，目录已切版仍按原编号和原选择自动补交一次', async () => {
  const originalImage = { ...image, content_version: 'f'.repeat(32) }
  let lookups = 0
  let sent
  let available = models
  const context = await readySession(originalImage, undefined, {
    modelCatalog: () => ({ models: available, status: 'ready' }),
    getImageDetails: async () => originalImage,
    getIdentificationRequest: async requestId => {
      assert.equal(requestId, sent.request_id)
      lookups++
      if (lookups === 3) return { request_id: requestId, result_id: 'recovered-result', status: 'SUCCEEDED' }
      const status = lookups === 1 ? 404 : 409
      const data = { request_id: requestId,
        error_code: status === 404 ? 'IDENTIFICATION_REQUEST_UNKNOWN' : 'IDENTIFICATION_REQUEST_NOT_ACCEPTED',
        resubmission_allowed: status === 409,
      }
      throw new AxiosError('write outcome', undefined, undefined, undefined, { status, data: { code: status, data } })
    },
  })
  context.setCreateImpl(async input => {
    if (sent === undefined) {
      sent = input
      available = [{ ...models[0], version: { id: 3, version: 'v3', status: 'AVAILABLE' } }]
    } else assert.deepEqual(input, sent)
    throw new AxiosError('Network Error', AxiosError.ERR_NETWORK)
  })

  assert.equal(await context.session.identify(), 'recovered-result')
  assert.equal(lookups, 3)
  assert.equal(context.createCalls.length, 2)
})

test('识别共用计算成果时，第二个任务的轮询和重试仍使用自己的编号', async () => {
  const model = { id: 10, name: '地物模型 A', version_id: 1, version: 'v1', status: 'RETAINED' }
  const queries = []
  const retried = []
  let initialRequest
  const { session, setCreateImpl, statusCalls } = await readySession(image, undefined, {
    async getIdentificationRequest(requestId) {
      queries.push(requestId)
      const initial = requestId === initialRequest
      return {
        request_id: requestId, result_id: 'shared-result', task_id: 22, attempt_no: initial ? 1 : 2,
        status: initial ? 'FAILED' : 'SUCCEEDED', retryable: initial,
        model, failure_detail: initial ? '第二个任务识别失败。' : null,
      }
    },
    async retryIdentificationResult(resultId, input) {
      retried.push([resultId, input])
      return { request_id: input.request_id, result_id: 'shared-result', task_id: 22, attempt_no: 2, status: 'PROCESSING' }
    },
  })
  setCreateImpl(async input => {
    initialRequest = input.request_id
    return { request_id: initialRequest, result_id: 'shared-result', task_id: 22, attempt_no: 1, status: 'PROCESSING' }
  })

  await assert.rejects(session.identify(), /第二个任务识别失败/)
  assert.equal(session.view.value.task.canRetry, true)
  assert.equal(await session.retryOriginal(), 'shared-result')
  assert.equal(retried.length, 1)
  const [[resultId, input]] = retried
  assert.equal(resultId, 'shared-result')
  assert.equal(input.task_id, 22)
  assert.equal(input.attempt_no, 1)
  assert.notEqual(input.request_id, initialRequest)
  assert.deepEqual(queries, [initialRequest, input.request_id])
  assert.deepEqual(statusCalls, [])
})

test('识别轮询收到取消终态后保留选择，只能按原选择明确新建', async () => {
  const initial = deferred()
  let firstRequestId
  const { session, createCalls, renderCalls, setCreateImpl } = await readySession(image, undefined, {
    async getIdentificationRequest(requestId) {
      return requestId === firstRequestId ? { request_id: requestId, ...await initial.promise }
        : { request_id: requestId, result_id: 'new-result', status: 'SUCCEEDED' }
    },
  })
  setCreateImpl(async ({ request_id }) => {
    firstRequestId = request_id
    return { result_id: 'cancelled-result', task_id: 34, current_attempt_no: 1,
      status: 'PROCESSING', task_status: 'QUEUED', can_cancel: true }
  })
  const run = session.identify()
  await setImmediate()
  assert.equal(session.view.value.task.canCancel, true)
  initial.resolve({ result_id: 'cancelled-result', task_id: 34, current_attempt_no: 1,
    status: 'CANCELLED', task_status: 'CANCELLED', can_cancel: false })
  assert.equal(await run, null)
  assert.equal(session.view.value.task.progress.label, '已取消排队')
  assert.equal(session.view.value.task.canRetry, false)
  assert.equal(session.view.value.task.canCreate, true)
  assert.equal(session.view.value.isIdentifying, false)
  assert.equal(session.view.value.selectedImageId, image.id)
  assert.deepEqual(renderCalls, [])
  assert.equal(createCalls.length, 1)
  setCreateImpl(async () => ({ result_id: 'new-result', status: 'SUCCEEDED' }))
  assert.equal(await session.createWithCurrentVersion(), 'new-result')
  assert.notEqual(createCalls[0].request_id, createCalls[1].request_id)
})

test('识别在后台确认停止前持续查询，确认后保留选择且不渲染未保存成果', async () => {
  const stopping = deferred()
  const stopped = deferred()
  const result = { result_id: 'stopped-result', task_id: 34, current_attempt_no: 1 }
  let reads = 0
  const { session, createCalls, renderCalls, setCreateImpl } = await readySession(image, undefined, {
    async getIdentificationRequest(requestId) {
      return { ...result, request_id: requestId, ...await (++reads === 1 ? stopping.promise : stopped.promise) }
    },
  })
  setCreateImpl(async () => ({ ...result, status: 'PROCESSING', task_status: 'RUNNING', can_stop: true }))
  const run = session.identify()
  await setImmediate()
  assert.equal(session.view.value.task.canStop, true)
  stopping.resolve({ status: 'STOPPING', task_status: 'STOPPING', can_stop: false })
  await setImmediate()
  assert.match(session.view.value.identificationStatus, /正在停止/)
  assert.equal(session.view.value.task.canCreate, false)
  stopped.resolve({ status: 'STOPPED', task_status: 'STOPPED', stop_preserves_shared_work: true })
  assert.equal(await run, null)
  assert.match(session.view.value.task.progress.label, /已停止.*其他任务仍需要的计算会继续/)
  assert.equal(session.view.value.task.canRetry, false)
  assert.equal(session.view.value.task.canCreate, true)
  assert.equal(session.view.value.selectedImageId, image.id)
  assert.deepEqual(renderCalls, [])
  assert.equal(createCalls.length, 1)
})

test('识别会话要求先选择影像和模型', async () => {
  const context = setup()
  const { session } = context
  await session.loadImages()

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
  await assert.rejects(session.identify(), /影像/)
  session.selectImage(1)
  await assert.rejects(session.identify(), /模型/)
})

test('识别会话保存完整结果并通过稳定标识读取色块', async () => {
  const context = await readySession()
  const { session } = context
  session.setCheckedLegends(['water', 'other', 'road'])

  assert.equal(await session.identify(), 'result-1')

  assert.deepEqual(context.createCalls.map(({ image_id, model_id }) => ({ image_id, model_id })), [{ image_id: 1, model_id: 10 }])
  assert.deepEqual(context.statusCalls, ['result-1'])
  assert.deepEqual(context.renderCalls, [{
    resultId: 'result-1',
    params: {
      bbox: '100,30,102,31',
      width: 1024,
      height: 512,
      srs: 'EPSG:4326',
      classes: [1, 3],
    },
  }])
  assert.equal(session.state.value.kind, 'result')
  assert.equal(session.state.value.resultId, 'result-1')
  assert.equal(session.view.value.hasResult, true)
  assert.equal(context.map.layers.length, 2)
})

test('同一原图重新发布地图时替换底图并保留已有识别成果', async () => {
  const original = { ...image, content_version: 'source-v1' }
  const { session, map } = await readySession(original)
  await session.identify()
  const [originalLayer, resultLayer] = map.layers
  session.updateSelectedImage({ ...original, layer_name: 'republished' })
  assert.equal(session.view.value.selectedImageId, image.id)
  assert.equal(session.view.value.hasResult, true)
  assert.equal(map.layers.length, 2)
  assert.ok(map.layers.includes(resultLayer))
  assert.ok(!map.layers.includes(originalLayer))
  assert.equal(map.fits.length, 1)
})

test('已识别影像的同一原图从未发布变成已发布时，保留成果并挂上原图', async () => {
  const original = { ...image, layer_name: null, wms_url: null, content_version: 'source-v1', map_status: 'publishing' }
  const { session, map } = await readySession(original)
  assert.equal(session.view.value.previewError, null)
  assert.equal(session.view.value.previewLoading, true)
  assert.equal(session.view.value.canIdentify, true)
  assert.deepEqual(map.layers, [])
  await session.identify()
  const result = map.layers[0]

  assert.equal(session.updateSelectedImage({ ...original, map_status: 'ready', layer_name: 'published' }), null)
  assert.equal(session.state.value.kind, 'result')
  assert.equal(map.layers.length, 2)
  const [resultLayer, originalLayer] = map.layers
  assert.equal(resultLayer, result)
  assert.ok(resultLayer.getZIndex() > (originalLayer.getZIndex() ?? 0))
  assert.equal(map.fits.length, 1)
  assert.equal(session.view.value.previewLoading, true)
  originalLayer.getSource().dispatchEvent('imageloadend')
  assert.equal(session.view.value.previewLoading, false)
})

test('识别原图请求按视口等比取图，底图重发后迟到的旧图不会入图', async () => {
  const original = { ...image, content_version: 'source-v1' }
  const pending = deferred()
  const requests = []
  const { session, map } = await readySession(original, (target, grid, signal) => {
    requests.push({ target, grid, signal })
    return pending.promise
  })
  await session.identify()
  const [oldLayer, resultLayer] = map.layers
  const bbox = [1000, 2000, 5096, 4048]
  const oldImage = oldLayer.getSource().getImage(bbox, 1, 1, getProjection('EPSG:3857'))
  oldImage.load()
  await setImmediate()
  assert.deepEqual(requests[0].target, { id: 1, content_version: 'source-v1', layer_name: 'river' })
  assert.deepEqual(requests[0].grid, { bbox, width: 2048, height: 1024 })

  session.updateSelectedImage({ ...original, layer_name: 'republished' })
  assert.equal(requests[0].signal.aborted, true)
  const currentLayers = [...map.layers]
  pending.resolve(new Blob(['delayed png'], { type: 'image/png' }))
  await setImmediate()
  assert.notEqual(oldImage.getState(), ImageState.LOADED)
  assert.deepEqual(map.layers, currentLayers)
  assert.ok(map.layers.includes(resultLayer))
  assert.ok(!map.layers.includes(oldLayer))
})

test('高分屏上的识别原图按请求范围完整定位', async t => {
  class DecodedImage {
    async decode() {}
  }
  const browserImages = { Image: DecodedImage, HTMLImageElement: DecodedImage, HTMLCanvasElement: class {}, HTMLVideoElement: class {} }
  Object.assign(globalThis, browserImages)
  t.after(() => { for (const name of Object.keys(browserImages)) delete globalThis[name] })
  let grid
  const { map } = await readySession(image, async (_target, requestGrid) => {
    grid = requestGrid
    return pngFile
  })
  const bbox = [1000, 2000, 1800, 2400]
  const viewImage = map.layers[0].getSource().getImage(bbox, 2, 2, getProjection('EPSG:3857'))
  viewImage.load()
  await setImmediate()
  assert.equal(viewImage.getState(), ImageState.LOADED)
  assert.deepEqual(grid, { bbox, width: 800, height: 400 })
  assert.equal(grid.width * viewImage.getResolution()[0] / viewImage.getPixelRatio(), 800)
  assert.equal(grid.height * viewImage.getResolution()[1] / viewImage.getPixelRatio(), 400)
})

test('目录原件换版后已选 ID 必须重新选择，已办识别结果保持可看', async () => {
  const selected = { ...image, content_version: 'source-v1' }
  const { session, map, createCalls } = await readySession(selected)
  await session.identify()
  const [baseLayer, resultLayer] = map.layers

  session.updateSelectedImage({ ...selected, image_name: '修改名称' })
  assert.equal(session.view.value.selectedImageId, image.id)
  assert.deepEqual(map.layers, [baseLayer, resultLayer])

  const replacement = { ...selected, content_version: 'source-v2' }
  assert.match(session.updateSelectedImage(replacement), /原图已替换.*重新选择/u)
  assert.equal(session.view.value.selectedImageId, null)
  assert.equal(session.view.value.hasResult, true)
  assert.deepEqual(map.layers, [resultLayer])
  await assert.rejects(session.identify(), /影像/u)
  assert.equal(createCalls.length, 1)
})

test('即时识别的 PNG 内部控制点在 Web Mercator 底图上正确定位，重挂地图后仍一致', async () => {
  const context = await readySession({ ...image, bbox: [100, 30, 120, 50] })
  const { session, map, renderCalls } = context
  const mercator = getProjection('EPSG:3857')
  await session.identify()

  const [{ params }] = renderCalls
  assert.deepEqual([params.bbox, params.srs, params.width, params.height], ['100,30,120,50', 'EPSG:4326', 1024, 1024])

  function assertControlPoint(resultMap) {
    const source = resultMap.layers[1].getSource()
    const [west, south, east, north] = source.getImageExtent()
    const geographicControl = [west + 256 / 1024 * (east - west), north - 256 / 1024 * (north - south)]
    // PROJ 的 EPSG:4326 → EPSG:3857 控制点 (105°E, 45°N)，取整至米。
    const actual = transform(geographicControl, source.getProjection(), mercator).map(Math.round)
    assert.deepEqual(actual, [11688547, 5621521])
    assert.ok(source.getImage(resultMap.fits[0], 10000, 1, mercator) instanceof ReprojImage)
    assert.equal(source.getInterpolate(), false)
  }

  assertControlPoint(map)
  const replacementMap = fakeMap()
  session.attachMap(replacementMap)
  assert.equal(map.layers.length, 0)
  assertControlPoint(replacementMap)
  assert.equal(renderCalls.length, 1)
  session.destroy()
})

test('无 WMS 的影像仍按合法范围定位，且可识别并显示分类结果', async () => {
  const context = await readySession({ ...image, wms_url: null, layer_name: null })
  assert.equal(context.map.layers.length, 0)
  assert.equal(context.map.fits.length, 1)
  assert.deepEqual(context.map.fits[0].map(Math.round), [11131949, 3503550, 11354588, 3632749])
  assert.equal(await context.session.identify(), 'result-1')
  assert.equal(context.session.view.value.hasResult, true)
  assert.equal(context.map.layers.length, 1)
  assert.deepEqual(context.map.layers[0].getSource().getImageExtent(), image.bbox)
  context.session.destroy()
})

test('识别结果生成中时持续轮询直到成功', async () => {
  const context = await readySession()
  context.setStatuses(['PROCESSING', 'PROCESSING', 'SUCCEEDED'])

  assert.equal(await context.session.identify(), 'result-1')

  assert.deepEqual(context.statusCalls, ['result-1', 'result-1', 'result-1'])
  assert.equal(context.getPollCount(), 2)
  assert.equal(context.renderCalls.length, 1)
})

test('识别结果失败时公开后端原因并恢复为可重试状态', async () => {
  const context = await readySession()
  context.setStatuses(['FAILED'])

  await assert.rejects(context.session.identify(), /模型推理失败/)

  assert.equal(context.session.state.value.kind, 'ready')
  assert.equal(context.session.view.value.isIdentifying, false)
  assert.equal(context.renderCalls.length, 0)
})

test('地图发布就绪保留识别失败原因，迟到的同版本排队快照不会撤下图层', async () => {
  const pending = { ...image, layer_name: null, wms_url: null, content_version: 'source-v1', map_status: 'pending' }
  const { session, map, setStatuses } = await readySession(pending)
  setStatuses(['FAILED'])
  await assert.rejects(session.identify(), /模型推理失败/u)

  session.updateSelectedImage({ ...pending, map_status: 'ready', layer_name: 'river' })
  assert.equal(session.view.value.identificationFailure, '模型推理失败')
  const [layer] = map.layers
  assert.ok(layer)

  session.updateSelectedImage({ ...pending, image_name: '新影像名称' })
  assert.equal(session.view.value.identificationFailure, '模型推理失败')
  assert.equal(session.view.value.selectedImage.image_name, '新影像名称')
  assert.deepEqual(map.layers, [layer])
})

test('未选择任何类别时保存结果但不显示色块', async () => {
  const context = await readySession()
  context.session.setCheckedLegends([])

  assert.equal(await context.session.identify(), 'result-1')

  assert.equal(context.session.state.value.kind, 'result')
  assert.equal(context.session.view.value.hasResult, true)
  assert.equal(context.renderCalls.length, 0)
  assert.equal(context.map.layers.length, 1)
})

test('非法选择不会破坏当前识别结果', async () => {
  const context = await readySession()
  await context.session.identify()

  assert.throws(() => context.session.selectImage(999), /列表里已找不到这张影像/)

  assert.equal(context.session.state.value.kind, 'result')
  assert.equal(context.session.view.value.hasResult, true)
  assert.equal(context.map.layers.length, 2)
  assert.deepEqual(context.revokedUrls, [])
})

test('选择变化会使在途识别失效且不会写入过期结果', async () => {
  const context = await readySession()
  const pending = deferred()
  context.setCreateImpl(() => pending.promise)

  const firstRun = context.session.identify()
  context.session.selectModel(11)
  pending.resolve({ result_id: 'stale-result', status: 'SUCCEEDED' })

  assert.equal(await firstRun, null)
  assert.equal(context.session.view.value.hasResult, false)
  assert.equal(context.session.state.value.kind, 'ready')
})

test('切换影像或模型会清除当前结果且不会自动重跑', async () => {
  const context = await readySession()
  const { session, createCalls } = context
  await session.identify()
  assert.equal(session.view.value.hasResult, true)
  assert.equal(createCalls.length, 1)

  const resultLayer = context.map.layers[1]
  session.setResultOpacity(0.35)
  assert.equal(resultLayer.getOpacity(), 0.35)
  assert.equal(createCalls.length, 1)

  session.selectImage(1)
  assert.equal(session.view.value.hasResult, false)
  assert.equal(createCalls.length, 1)
  assert.deepEqual(context.revokedUrls, ['blob:result-1'])

  session.selectModel(11)
  assert.equal(session.view.value.hasResult, false)
  assert.equal(createCalls.length, 1)
})

test('取消和勾回道路只重绘同一成果，并保留结果标识和透明度', async () => {
  const { session, map, createCalls, statusCalls, renderCalls } = await readySession()
  await session.identify()
  session.setResultOpacity(0.35)

  session.setCheckedLegends(['buildingStructure', 'water', 'planting', 'forest'])
  await setImmediate()
  assert.equal(session.state.value.resultId, 'result-1')
  assert.ok(session.view.value.hasResult)
  assert.equal(map.layers.length, 2)
  assert.equal(map.layers.at(-1).getOpacity(), 0.35)

  session.setCheckedLegends([])
  assert.equal(map.layers.length, 1)
  assert.equal(session.state.value.resultId, 'result-1')

  session.setCheckedLegends(['buildingStructure', 'water', 'planting', 'forest', 'road'])
  await setImmediate()
  assert.equal(map.layers.length, 2)
  assert.equal(map.layers.at(-1).getOpacity(), 0.35)
  assert.deepEqual(renderCalls.map(({ resultId, params }) => [resultId, params.classes]), [
    ['result-1', [5, 1, 4, 2, 3]], ['result-1', [5, 1, 4, 2]], ['result-1', [5, 1, 4, 2, 3]],
  ])
  assert.deepEqual(createCalls.map(({ image_id, model_id }) => ({ image_id, model_id })), [{ image_id: 1, model_id: 10 }])
  assert.deepEqual(statusCalls, ['result-1'])
})

test('识别处理中改变类别仍轮询同一任务，完成后按最后选择出图', async () => {
  const context = await readySession()
  const { session, createCalls, statusCalls, renderCalls } = context
  const waiting = deferred()
  const poll = deferred()
  context.setStatuses(['PROCESSING', 'SUCCEEDED'])
  context.setWaitImpl(() => {
    waiting.resolve()
    return poll.promise
  })

  const result = session.identify()
  await waiting.promise
  session.setCheckedLegends(['road'])
  session.setCheckedLegends(['water', 'forest'])
  assert.ok(session.view.value.isIdentifying)
  assert.match(session.view.value.identificationStatus, /正在识别/)
  assert.equal(renderCalls.length, 0)

  poll.resolve()
  assert.equal(await result, 'result-1')
  assert.equal(createCalls.length, 1)
  assert.deepEqual(statusCalls, ['result-1', 'result-1'])
  assert.deepEqual(renderCalls.map(({ resultId, params }) => [resultId, params.classes]), [['result-1', [1, 2]]])
})

test('快速切换只请求在途和最后选项，迟到的分类图不会上图', async t => {
  const context = await readySession()
  const { session, map, renderCalls, revokedUrls, createCalls } = context
  await session.identify()
  const originalLayer = map.layers.at(-1)
  const originalSource = originalLayer.getSource()
  const oldRequest = deferred()
  const finalRequest = deferred()
  const png = new Blob(['png'], { type: 'image/png' })
  t.after(() => {
    session.destroy()
    oldRequest.resolve(png)
    finalRequest.resolve(png)
  })
  context.setRenderImpl((_id, { classes }) => classes[0] === 1 ? oldRequest.promise : finalRequest.promise)
  session.setCheckedLegends(['water'])
  session.setCheckedLegends(['road'])
  session.setCheckedLegends(['forest'])
  assert.deepEqual(renderCalls.slice(1).map(call => call.params.classes), [[1]])
  assert.equal(map.layers.at(-1).getSource(), originalSource)
  assert.ok(session.view.value.showingPrevious)

  oldRequest.resolve(png)
  await setImmediate()
  assert.deepEqual(renderCalls.slice(1).map(({ resultId, params }) => [resultId, params.classes]), [
    ['result-1', [1]], ['result-1', [2]],
  ])
  assert.equal(map.layers.at(-1).getSource(), originalSource)
  assert.deepEqual(revokedUrls, [])

  finalRequest.resolve(png)
  await setImmediate()
  assert.equal(map.layers.length, 2)
  assert.equal(map.layers.at(-1), originalLayer)
  assert.notEqual(map.layers.at(-1).getSource(), originalSource)
  assert.deepEqual(revokedUrls, ['blob:result-1'])
  assert.equal(session.state.value.resultId, 'result-1')
  assert.equal(createCalls.length, 1)
})

test('更新分类图失败保留上一张图，重试只请求当前选择', async () => {
  const context = await readySession()
  const { session, map, createCalls, renderCalls } = context
  await session.identify()
  const originalSource = map.layers.at(-1).getSource()
  context.setRenderImpl(async () => { throw new AxiosError('Network Error', 'ERR_NETWORK') })

  session.setCheckedLegends(['road'])
  await setImmediate()
  assert.equal(map.layers.at(-1).getSource(), originalSource)
  assert.ok(session.view.value.showingPrevious)
  assert.match(session.view.value.renderError, /重试分类图/)

  context.setRenderImpl(async () => new Blob(['png']))
  await session.retryRendering()
  assert.notEqual(map.layers.at(-1).getSource(), originalSource)
  assert.equal(session.view.value.renderError, null)
  assert.deepEqual(renderCalls.slice(1).map(call => [call.resultId, call.params.classes]), [
    ['result-1', [3]], ['result-1', [3]],
  ])
  assert.equal(createCalls.length, 1)
})

test('销毁会话会移除图层并使在途结果失效', async () => {
  const context = await readySession()
  await context.session.identify()
  assert.equal(context.map.layers.length, 2)

  const pending = deferred()
  context.setCreateImpl(() => pending.promise)
  const run = context.session.identify()
  context.session.destroy()
  pending.resolve({ result_id: 'late-result', status: 'SUCCEEDED' })

  assert.equal(await run, null)
  assert.equal(context.map.layers.length, 0)
  assert.deepEqual(context.revokedUrls, ['blob:result-1'])
  assert.equal(context.session.state.value.kind, 'destroyed')
  await assert.rejects(context.session.identify(), /销毁/)
})


test('状态查询短暂断连后一次点击自动出图且不重新提交识别', async () => {
  const context = await readySession()
  context.setStatuses([new AxiosError('Network Error', 'ERR_NETWORK'), 'SUCCEEDED'])

  assert.equal(await context.session.identify(), 'result-1')

  assert.equal(context.session.view.value.hasResult, true)
  assert.equal(context.map.layers.length, 2)
  assert.equal(context.createCalls.length, 1)
  assert.deepEqual(context.statusCalls, ['result-1', 'result-1'])
})


function httpError(status) {
  return new AxiosError(`HTTP ${status}`, 'ERR_BAD_RESPONSE', undefined, undefined, {
    status, data: {}, headers: {}, config: {}, statusText: String(status),
  })
}

for (const error of [httpError(500), httpError(502), httpError(503), httpError(504),
  new AxiosError('timeout', 'ECONNABORTED'), new AxiosError('timeout', 'ETIMEDOUT')]) {
  test(`查询遇到 ${error.message} 后自动恢复出图`, async () => {
    const context = await readySession()
    context.setStatuses(['PROCESSING', error, 'SUCCEEDED'])
    assert.equal(await context.session.identify(), 'result-1')
    assert.equal(context.map.layers.length, 2)
    assert.equal(context.createCalls.length, 1)
  })
}

for (const seconds of [155, 601]) {
  test(`后台处理 ${seconds} 秒仍保持加载并一次点击自动出图`, async () => {
    const context = await readySession()
    context.setStatuses([...Array(seconds).fill('PROCESSING'), 'SUCCEEDED'])
    context.setWaitImpl(async () => {
      assert.equal(context.session.view.value.isIdentifying, true)
      if (context.getPollCount() === seconds) {
        assert.equal(context.session.view.value.identificationStatus, `正在识别，已等待 ${seconds - 1} 秒`)
      }
      await assert.rejects(context.session.identify(), /正在进行/)
    })

    assert.equal(await context.session.identify(), 'result-1')
    assert.equal(context.createCalls.length, 1)
    assert.equal(context.getPollCount(), seconds)
    assert.equal(context.session.view.value.hasResult, true)
    assert.equal(context.session.view.value.identificationStatus, '')
    assert.equal(context.renderCalls.length, 1)
  })
}

test('长时间处理后短暂断连仍自动恢复同一任务', async () => {
  const context = await readySession()
  context.setStatuses([
    ...Array(155).fill('PROCESSING'),
    new AxiosError('Network Error', 'ERR_NETWORK'),
    'PROCESSING',
    'SUCCEEDED',
  ])

  assert.equal(await context.session.identify(), 'result-1')
  assert.equal(context.createCalls.length, 1)
  assert.equal(new Set(context.statusCalls).size, 1)
  assert.equal(context.renderCalls.length, 1)
})

test('成功查询后重新计算连续断连时长', async () => {
  const context = await readySession()
  const errors = Array.from({ length: 90 }, () => new AxiosError('Network Error', 'ERR_NETWORK'))
  context.setStatuses([...errors, 'PROCESSING', ...errors, 'SUCCEEDED'])

  assert.equal(await context.session.identify(), 'result-1')
  assert.equal(context.createCalls.length, 1)
  assert.equal(context.renderCalls.length, 1)
})

test('查询中断显示重连提示，恢复后重新显示处理中', async () => {
  const context = await readySession()
  const messages = []
  context.setStatuses(['PROCESSING', new AxiosError('Network Error', 'ERR_NETWORK'), 'PROCESSING', 'SUCCEEDED'])
  context.setWaitImpl(async () => {
    messages.push(context.session.view.value.identificationStatus)
    assert.equal(context.session.view.value.isIdentifying, true)
  })

  const run = context.session.identify()
  assert.equal(context.session.view.value.identificationStatus, '正在提交识别任务，已等待 0 秒')
  assert.equal(await run, 'result-1')
  assert.deepEqual(messages, [
    '正在识别，已等待 0 秒',
    '连接暂时中断，正在重新连接，已等待 1 秒',
    '正在识别，已等待 2 秒',
  ])
  assert.equal(context.session.view.value.identificationStatus, '')
})

test('长时间处理后真正失败仍显示后端原因并允许重试', async () => {
  const context = await readySession()
  context.setStatuses([...Array(155).fill('PROCESSING'), 'FAILED'])

  await assert.rejects(context.session.identify(), /模型推理失败/)
  assert.equal(context.session.view.value.isIdentifying, false)
  assert.equal(context.session.view.value.identificationStatus, '')
  assert.equal(context.renderCalls.length, 0)
  context.setStatuses(['SUCCEEDED'])
  assert.equal(await context.session.identify(), 'result-1')
})

test('查询持续断连达到重连上限后提示查看历史记录', async () => {
  const pending = { ...image, layer_name: null, wms_url: null, content_version: 'source-v1', map_status: 'pending' }
  const context = await readySession(pending)
  context.setStatuses([new AxiosError('Network Error', 'ERR_NETWORK')])
  await assert.rejects(
    context.session.identify(),
    /识别任务已提交，暂时查不到最新进度.*继续查询.*无需重新提交/,
  )
  assert.ok(context.statusCalls.length > 3)
  assert.equal(context.getPollCount(), context.statusCalls.length - 1)
  assert.equal(context.session.view.value.isIdentifying, false)
  assert.equal(context.session.view.value.hasResult, false)
  assert.equal(context.renderCalls.length, 0)
  context.session.updateSelectedImage({ ...pending, map_status: 'ready', layer_name: 'river' })
  assert.equal(context.session.view.value.canContinueQuery, true)
  assert.match(context.session.view.value.identificationFailure, /暂时查不到最新进度/u)
})

test('临时断连超过三次后仍继续轮询并最终成功', async () => {
  const context = await readySession()
  const temporaryErrors = Array.from(
    { length: 4 },
    () => new AxiosError('socket reset', 'ECONNRESET'),
  )
  context.setStatuses([...temporaryErrors, 'SUCCEEDED'])

  assert.equal(await context.session.identify(), 'result-1')
  assert.equal(context.statusCalls.length, 5)
  assert.equal(context.getPollCount(), 4)
  assert.equal(context.session.view.value.hasResult, true)
})

test('多次临时断连和处理中状态后仍可继续成功', async () => {
  const context = await readySession()
  const error = new AxiosError('Network Error', 'ERR_NETWORK')
  context.setStatuses([error, error, error, 'PROCESSING', error, error, error, 'SUCCEEDED'])
  assert.equal(await context.session.identify(), 'result-1')
  assert.equal(context.map.layers.length, 2)
  assert.equal(context.createCalls.length, 1)
})

for (const error of [httpError(401), httpError(403), httpError(404), httpError(422),
  new AxiosError('cancelled', 'ERR_CANCELED'), new Error('unexpected error')]) {
  test(`查询遇到 ${error.message} 直接报错且不重试`, async () => {
    const context = await readySession()
    context.setStatuses([error])
    await assert.rejects(context.session.identify(), actual => actual === error)
    assert.equal(context.getPollCount(), 0)
    assert.equal(context.renderCalls.length, 0)
  })
}

for (const action of ['resume', 'selectImage', 'selectModel', 'destroy']) {
  test(`重试等待期间保持加载，${action} 后正确处理结果`, async () => {
    const context = await readySession()
    const waiting = deferred()
    const release = deferred()
    context.setWaitImpl(() => { waiting.resolve(); return release.promise })
    context.setStatuses([httpError(500), 'SUCCEEDED'])
    const run = context.session.identify()
    await waiting.promise
    assert.equal(context.session.view.value.isIdentifying, true)
    assert.equal(context.session.view.value.hasResult, false)
    if (action === 'selectImage') context.session.selectImage(1)
    if (action === 'selectModel') context.session.selectModel(11)
    if (action === 'destroy') context.session.destroy()
    release.resolve()
    const result = await run
    if (action === 'resume') {
      assert.equal(result, 'result-1')
      assert.equal(context.map.layers.length, 2)
    } else {
      assert.equal(result, null)
      assert.equal(context.statusCalls.length, 1)
      assert.equal(context.renderCalls.length, 0)
      assert.equal(context.session.view.value.hasResult, false)
    }
    assert.equal(context.session.view.value.isIdentifying, false)
  })
}
