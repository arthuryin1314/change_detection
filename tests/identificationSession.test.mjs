import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import { fileURLToPath } from 'node:url'
import { get as getProjection, transform } from 'ol/proj.js'
import ReprojImage from 'ol/reproj/Image.js'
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
    model_type: 'land-cover',
    business_capabilities: ['land-cover'],
    production_version_id: 1,
    version: { id: 1, status: 'AVAILABLE', version: 'v1' },
    framework: 'PyTorch',
    weight: 'a.pth',
    model_file: 'a.py',
    description: null,
    update_date: null,
  },
  {
    id: 11,
    model_name: '地物模型 B',
    model_type: 'land-cover',
    business_capabilities: ['land-cover'],
    production_version_id: 2,
    version: { id: 2, status: 'AVAILABLE', version: 'v2' },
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
        getCenter() { return [100, 30] },
        getZoom() { return 8 },
        getProjection() { return 'EPSG:3857' },
      }
    },
  }
}

function setup(imageRecord = image) {
  const createCalls = []
  const statusCalls = []
  const renderCalls = []
  const revokedUrls = []
  let modelParams
  let createImpl = async () => ({ result_id: 'result-1', status: statuses[0] })
  let statuses = ['SUCCEEDED']
  let objectUrlSequence = 0
  let pollCount = 0
  let now = 0
  let waitImpl = async () => {}
  const session = createIdentificationSession({
    queryImages: async () => ({
      items: [imageRecord],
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
            model_type: 'change-detection',
            business_capabilities: [],
            production_version_id: null,
            version: { id: 3, status: 'AVAILABLE', version: 'v1' },
            framework: 'PyTorch',
            weight: 'change.pth',
            model_file: 'change.py',
            description: null,
            update_date: null,
          },
          {
            id: 13,
            model_name: '仅技术可用的地物模型',
            model_type: 'land-cover',
            business_capabilities: [],
            production_version_id: null,
            version: { id: 4, status: 'AVAILABLE', version: 'v1' },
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
    createIdentificationResult: payload => {
      createCalls.push(payload)
      return createImpl(payload)
    },
    getIdentificationResult: async resultId => {
      statusCalls.push(resultId)
      const status = statuses.length === 1 ? statuses[0] : statuses.shift()
      if (status instanceof Error) throw status
      return {
        result_id: resultId,
        status,
        failure_detail: status === 'FAILED' ? '模型推理失败' : null,
      }
    },
    renderIdentificationResult: async (resultId, params) => {
      renderCalls.push({ resultId, params })
      return new Blob(['png'], { type: 'image/png' })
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
    getModelParams() {
      return modelParams
    },
    getPollCount() {
      return pollCount
    },
    setCreateImpl(nextImpl) {
      createImpl = nextImpl
    },
    setWaitImpl(nextImpl) {
      waitImpl = nextImpl
    },
    setStatuses(nextStatuses) {
      statuses = [...nextStatuses]
    },
  }
}

async function readySession(imageRecord = image) {
  const context = setup(imageRecord)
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
    modelType: 'land-cover',
    business: 'land-cover',
  })
  await assert.rejects(session.identify(), /影像/)
  session.selectImage(1)
  await assert.rejects(session.identify(), /模型/)
})

test('识别会话保存完整结果并通过稳定标识读取色块', async () => {
  const context = await readySession()
  const { session } = context
  session.setCheckedLegends(['water', 'other', 'road'])

  assert.equal(await session.identify(), 'result-1')

  assert.deepEqual(context.createCalls, [{ image_id: 1, model_id: 10 }])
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

test('动态模型目录超过一页时仍可选择后续登记的生产模型', async () => {
  const catalog = Array.from({ length: 101 }, (_, index) => ({ ...models[0], id: index + 100 }))
  const pages = []
  const unexpected = async () => { throw new Error('Unexpected inference request') }
  const session = createIdentificationSession({
    queryImages: async () => ({ items: [], total: 0, page: 1, pageSize: 100, totalPages: 0 }),
    getModelList: async params => {
      pages.push(params.page)
      return {
        items: catalog.slice((params.page - 1) * 100, params.page * 100),
        total: 101, page: params.page, pageSize: 100, can_manage: false,
      }
    },
    createIdentificationResult: unexpected,
    getIdentificationResult: unexpected,
    renderIdentificationResult: unexpected,
  })
  await session.loadCatalogs()
  assert.equal(session.view.value.models.length, 101)
  assert.deepEqual(pages, [1, 2])
  session.selectModel(200)
  assert.equal(session.view.value.selectedModelId, 200)
  session.destroy()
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

  assert.throws(() => context.session.selectImage(999), /当前目录/)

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

test('切换影像、模型或类别会清除结果且不会自动重跑', async () => {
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

  await session.identify()
  session.setCheckedLegends(['forest'])
  assert.equal(session.view.value.hasResult, false)
  assert.equal(createCalls.length, 2)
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
  assert.equal(context.session.view.value.identificationStatus, '正在提交识别，已等待 0 秒')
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
  const context = await readySession()
  context.setStatuses([new AxiosError('Network Error', 'ERR_NETWORK')])
  await assert.rejects(
    context.session.identify(),
    /持续无法查询识别状态，任务可能仍在后台执行，请前往识别历史查看/,
  )
  assert.ok(context.statusCalls.length > 3)
  assert.equal(context.getPollCount(), context.statusCalls.length - 1)
  assert.equal(context.session.view.value.isIdentifying, false)
  assert.equal(context.session.view.value.hasResult, false)
  assert.equal(context.renderCalls.length, 0)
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
