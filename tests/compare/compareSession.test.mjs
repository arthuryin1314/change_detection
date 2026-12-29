import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AxiosError } from 'axios'
import { get as getProjection } from 'ol/proj.js'
import TileState from 'ol/TileState.js'
import { createTestServer } from '../support/vite.mjs'

globalThis.window = { location: { origin: 'http://localhost' } }

const server = await createTestServer()

const { createCompareSession: makeCompareSession } = await server.ssrLoadModule(
  '/src/views/compare/compareSession.ts',
)
const createCompareSession = (requestMap = async () => assert.fail('本测试未启动地图请求')) => makeCompareSession(requestMap)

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

const secondImage = {
  ...image,
  id: 2,
  image_name: '湖泊影像',
  layer_name: 'lake',
}

const invalidImage = {
  ...image,
  id: 3,
  image_name: '无效影像',
  layer_name: null,
  wms_url: null,
}

function fakeMap() {
  const layers = []
  const fitCalls = []
  const listeners = new Map()
  const view = {
    center: [0, 0],
    zoom: 2,
    setCenterCalls: 0,
    setZoomCalls: 0,
    cancelAnimationsCalls: 0,
    fit(...args) {
      fitCalls.push(args)
    },
    getCenter() {
      return this.center
    },
    getZoom() {
      return this.zoom
    },
    getProjection() {
      return 'EPSG:3857'
    },
    setCenter(center) {
      this.setCenterCalls += 1
      this.center = center
      emit('change:center')
    },
    setZoom(zoom) {
      this.setZoomCalls += 1
      this.zoom = zoom
      emit('change:resolution')
    },
    cancelAnimations() {
      this.cancelAnimationsCalls += 1
    },
    on(type, listener) {
      const current = listeners.get(type) || []
      current.push(listener)
      listeners.set(type, current)
      return {
        target: this,
        type,
        listener,
      }
    },
    removeEventListener(type, listener) {
      const current = listeners.get(type) || []
      listeners.set(type, current.filter(item => item !== listener))
    },
  }
  function emit(type) {
    for (const listener of listeners.get(type) || []) listener()
  }
  return {
    layers,
    fitCalls,
    updateSizeCalls: 0,
    addLayer(layer) {
      layers.push(layer)
    },
    removeLayer(layer) {
      const index = layers.indexOf(layer)
      if (index >= 0) layers.splice(index, 1)
    },
    getView() {
      return view
    },
    view,
    emit(type) {
      emit(type)
    },
    updateSize() {
      this.updateSizeCalls += 1
    },
  }
}

test('选择有效影像会公开选中项、加载影像图层并按 bbox 定位', () => {
  const session = createCompareSession()
  const map = fakeMap()

  session.attachMap('left', map)
  session.selectImage('left', image)

  assert.equal(session.view.value.left.selectedImage, image)
  assert.equal(session.view.value.left.map, map)
  assert.equal(map.layers.length, 1)
  assert.deepEqual(map.layers[0].getExtent()?.map(Math.round), [11131949, 3503550, 11354588, 3632749])
  assert.equal(map.fitCalls.length, 1)
  assert.deepEqual(map.fitCalls[0][1].padding, [40, 40, 40, 40])
  assert.equal(map.fitCalls[0][1].duration, 500)
  assert.equal(map.fitCalls[0][1].maxZoom, 18)
})

test('缺失或无效的影像范围仍可挂载图层，瓦片沿用地图视口范围', () => {
  const session = createCompareSession()
  const map = fakeMap()
  session.attachMap('left', map)

  for (const bbox of [null, [102, 30, 100, 31], [100, 30, 102, 91]]) {
    session.selectImage('left', { ...image, bbox })
    assert.equal(map.layers.length, 1)
    assert.equal(map.layers[0].getExtent(), undefined)
  }
  assert.equal(map.fitCalls.length, 0)
})

test('选择未发布的其他影像会报错并保留旧选中项与图层', () => {
  const session = createCompareSession()
  const map = fakeMap()

  session.attachMap('left', map)
  session.selectImage('left', image)
  const oldLayer = map.layers[0]

  assert.throws(
    () => session.selectImage('left', invalidImage),
    /没有可用的地图图层/,
  )
  assert.equal(session.view.value.left.selectedImage, image)
  assert.deepEqual(map.layers, [oldLayer])
})

test('切换影像时取消旧瓦片请求，旧响应晚到也不能替换当前图层', async () => {
  const pending = Promise.withResolvers()
  const requests = []
  const session = createCompareSession((target, grid, signal) => {
    requests.push({ target, grid, signal })
    return pending.promise
  })
  const map = fakeMap()
  session.attachMap('left', map)
  session.selectImage('left', { ...image, content_version: 'river-v1' })
  const tile = map.layers[0].getSource().getTile(1, 1, 0, 1, getProjection('EPSG:3857'))
  tile.load()
  await setImmediate()
  assert.deepEqual(requests[0].target, { id: 1, content_version: 'river-v1', layer_name: 'river' })
  assert.deepEqual(requests[0].grid, { bbox: [0, 0, 20037508.342789244, 20037508.342789244], width: 256, height: 256 })

  session.selectImage('left', secondImage)
  assert.equal(requests[0].signal.aborted, true)
  const newLayer = map.layers[0]
  pending.resolve(new Blob(['delayed png'], { type: 'image/png' }))
  await setImmediate()
  assert.notEqual(tile.getState(), TileState.LOADED)
  assert.deepEqual(map.layers, [newLayer])
  assert.equal(session.view.value.left.layerError, null)
})

test('旧地图地址被拒绝时移除整层并提示重新选择，仍可加载另一张影像', async () => {
  const session = createCompareSession(async () => {
    throw new AxiosError('not found', AxiosError.ERR_BAD_REQUEST, undefined, undefined, { status: 404 })
  })
  const map = fakeMap()
  session.attachMap('left', map)
  session.selectImage('left', image)
  const tile = map.layers[0].getSource().getTile(1, 1, 0, 1, getProjection('EPSG:3857'))
  tile.load()
  await setImmediate()
  assert.deepEqual(map.layers, [])
  assert.match(session.view.value.left.layerError, /已失效.*重新选择/u)
  assert.equal(session.view.value.left.canRetryLayer, false)
  session.selectImage('left', secondImage)
  assert.equal(map.layers.length, 1)
  assert.equal(session.view.value.left.layerError, null)
})

test('影像图层加载失败保留选中项，重试或换图后忽略旧图层的错误', () => {
  const session = createCompareSession()
  const map = fakeMap()
  session.attachMap('left', map)
  session.selectImage('left', image)

  const source = map.layers[0].getSource()
  assert.equal(session.view.value.left.layerLoading, false, '视口在影像外时没有瓦片请求')
  source.dispatchEvent('tileloadstart')
  assert.equal(session.view.value.left.layerLoading, true)
  assert.equal(session.view.value.right.layerLoading, false)
  source.dispatchEvent('tileloaderror')
  source.dispatchEvent('tileloaderror')
  assert.match(session.view.value.left.layerError, /影像暂时无法显示.*重试/)
  assert.equal(session.view.value.left.selectedImage, image)
  assert.equal(session.view.value.right.layerError, null)
  assert.equal(session.view.value.left.layerLoading, false)

  session.retryLayer('left')
  const retrySource = map.layers[0].getSource()
  session.retryLayer('left')
  source.dispatchEvent('tileloaderror')
  source.dispatchEvent('tileloadend')
  assert.equal(session.view.value.left.layerError, null)
  assert.equal(session.view.value.left.layerLoading, false)
  retrySource.dispatchEvent('tileloadstart')
  assert.equal(session.view.value.left.layerLoading, true)
  assert.equal(session.view.value.left.selectedImage, image)
  assert.notEqual(retrySource, source)
  assert.equal(map.layers[0].getSource(), retrySource)

  retrySource.dispatchEvent('tileloadend')
  assert.equal(session.view.value.left.layerLoading, false)
})

test('地图重新挂载后会恢复该侧已选影像图层', () => {
  const session = createCompareSession()
  const firstMap = fakeMap()
  const secondMap = fakeMap()

  session.attachMap('left', firstMap)
  session.selectImage('left', image)
  session.detachMap('left')
  assert.equal(session.view.value.left.selectedImage, image)
  assert.equal(firstMap.layers.length, 0)

  session.attachMap('left', secondMap)
  assert.equal(session.view.value.left.map, secondMap)
  assert.equal(secondMap.layers.length, 1)
})

test('清空一侧选中项会移除图层但不影响另一侧', () => {
  const session = createCompareSession()
  const leftMap = fakeMap()
  const rightMap = fakeMap()

  session.attachMap('left', leftMap)
  session.attachMap('right', rightMap)
  session.selectImage('left', image)
  session.selectImage('right', secondImage)
  session.selectImage('left', null)

  assert.equal(session.view.value.left.selectedImage, null)
  assert.equal(leftMap.layers.length, 0)
  assert.equal(session.view.value.right.selectedImage, secondImage)
  assert.equal(rightMap.layers.length, 1)
})

test('模式、同步开关和卷帘比例可通过单一 view 观察', async () => {
  const session = createCompareSession()

  assert.equal(session.view.value.mode, 'twoScreen')
  assert.equal(session.view.value.syncEnabled, false)
  assert.equal(session.view.value.wipeRatio, 50)

  session.setWipeRatio(120)
  assert.equal(session.view.value.wipeRatio, 100)
  session.setWipeRatio(-10)
  assert.equal(session.view.value.wipeRatio, 0)
  await session.setMode('wipe')
  assert.equal(session.view.value.mode, 'wipe')
  assert.equal(session.view.value.syncEnabled, true)
  session.setSyncEnabled(false)
  assert.equal(session.view.value.syncEnabled, true)
  await session.setMode('twoScreen')
  session.setSyncEnabled(false)
  assert.equal(session.view.value.syncEnabled, false)
})

test('开启同步会立即让右图对齐左图，并公开共享视角', () => {
  const session = createCompareSession()
  const leftMap = fakeMap()
  const rightMap = fakeMap()
  leftMap.view.center = [12, 34]
  leftMap.view.zoom = 9
  rightMap.view.center = [-1, -2]
  rightMap.view.zoom = 3

  session.attachMap('left', leftMap)
  session.attachMap('right', rightMap)
  session.setSyncEnabled(true)

  assert.deepEqual(rightMap.view.center, [12, 34])
  assert.equal(rightMap.view.zoom, 9)
  assert.deepEqual(session.view.value.comparisonCenter, [12, 34])
  assert.equal(session.view.value.comparisonZoom, 9)
})

test('同步视角支持双向变化且不会循环触发', () => {
  const session = createCompareSession()
  const leftMap = fakeMap()
  const rightMap = fakeMap()
  session.attachMap('left', leftMap)
  session.attachMap('right', rightMap)
  session.setSyncEnabled(true)

  leftMap.view.setCenter([10, 20])
  leftMap.view.setZoom(8)
  assert.deepEqual(rightMap.view.center, [10, 20])
  assert.equal(rightMap.view.zoom, 8)

  rightMap.view.setCenter([-10, -20])
  rightMap.view.setZoom(5)
  assert.deepEqual(leftMap.view.center, [-10, -20])
  assert.equal(leftMap.view.zoom, 5)
  assert.ok(leftMap.view.setCenterCalls < 5)
  assert.ok(rightMap.view.setCenterCalls < 5)
})

test('关闭同步后单侧视角变化不会影响另一侧', () => {
  const session = createCompareSession()
  const leftMap = fakeMap()
  const rightMap = fakeMap()
  session.attachMap('left', leftMap)
  session.attachMap('right', rightMap)

  leftMap.view.setCenter([10, 20])
  leftMap.view.setZoom(8)
  assert.deepEqual(rightMap.view.center, [0, 0])
  assert.equal(rightMap.view.zoom, 2)
})

test('进入卷帘模式会强制同步、立即对齐并在 nextTick 刷新地图尺寸', async () => {
  const { nextTick } = await import('vue')
  const session = createCompareSession()
  const leftMap = fakeMap()
  const rightMap = fakeMap()
  leftMap.view.center = [12, 34]
  leftMap.view.zoom = 9
  rightMap.view.center = [-1, -2]
  rightMap.view.zoom = 3
  session.attachMap('left', leftMap)
  session.attachMap('right', rightMap)

  session.setMode('wipe')
  assert.equal(session.view.value.syncEnabled, true)
  assert.deepEqual(rightMap.view.center, [12, 34])
  assert.equal(rightMap.view.zoom, 9)
  assert.equal(leftMap.updateSizeCalls, 0)
  assert.equal(rightMap.updateSizeCalls, 0)

  await nextTick()
  assert.equal(leftMap.updateSizeCalls, 1)
  assert.equal(rightMap.updateSizeCalls, 1)
})

test('交换会搬运现有图层并保留共同视角，不重复启动 bbox fit', () => {
  const session = createCompareSession()
  const leftMap = fakeMap()
  const rightMap = fakeMap()
  session.attachMap('left', leftMap)
  session.attachMap('right', rightMap)
  session.selectImage('left', image)
  session.selectImage('right', secondImage)
  session.setSyncEnabled(true)
  leftMap.view.center = [20, 30]
  leftMap.view.zoom = 7
  leftMap.emit('change:center')
  const leftLayer = leftMap.layers[0]
  const rightLayer = rightMap.layers[0]
  const leftSource = leftLayer.getSource()
  leftSource.dispatchEvent('tileloadstart')
  const leftFitCount = leftMap.fitCalls.length
  const rightFitCount = rightMap.fitCalls.length

  session.swap()

  assert.equal(session.view.value.left.selectedImage, secondImage)
  assert.equal(session.view.value.right.selectedImage, image)
  assert.deepEqual(leftMap.layers, [rightLayer])
  assert.deepEqual(rightMap.layers, [leftLayer])
  assert.equal(session.view.value.left.layerLoading, false)
  assert.equal(session.view.value.right.layerLoading, true)
  leftSource.dispatchEvent('tileloadend')
  assert.equal(session.view.value.right.layerLoading, false)
  leftSource.dispatchEvent('tileloadstart')
  leftSource.dispatchEvent('tileloadend')
  assert.equal(session.view.value.right.layerLoading, false)
  assert.equal(leftMap.fitCalls.length, leftFitCount)
  assert.equal(rightMap.fitCalls.length, rightFitCount)
  assert.deepEqual(rightMap.view.center, [20, 30])
  assert.equal(rightMap.view.zoom, 7)
})

test('快速换图后旧 bbox fit 回调不会覆盖当前共享视角', () => {
  const session = createCompareSession()
  const map = fakeMap()
  session.attachMap('left', map)
  session.selectImage('left', image)
  const oldFitCallback = map.fitCalls[0][1].callback
  const cancelCount = map.view.cancelAnimationsCalls

  session.selectImage('left', secondImage)
  assert.equal(map.view.cancelAnimationsCalls, cancelCount + 1)
  const currentFitCallback = map.fitCalls[1][1].callback
  map.view.center = [50, 60]
  map.view.zoom = 10

  oldFitCallback(true)
  assert.deepEqual(session.view.value.comparisonCenter, [0, 0])
  assert.equal(session.view.value.comparisonZoom, 2)

  currentFitCallback(false)
  assert.deepEqual(session.view.value.comparisonCenter, [0, 0])
  assert.equal(session.view.value.comparisonZoom, 2)

  currentFitCallback(true)
  assert.deepEqual(session.view.value.comparisonCenter, [50, 60])
  assert.equal(session.view.value.comparisonZoom, 10)
})

test('重置会清空两侧图层和选中项、恢复默认视角并保留对比控制状态', async () => {
  const session = createCompareSession()
  const leftMap = fakeMap()
  const rightMap = fakeMap()
  const defaultCenter = [...session.view.value.comparisonCenter]
  const defaultZoom = session.view.value.comparisonZoom

  session.attachMap('left', leftMap)
  session.attachMap('right', rightMap)
  leftMap.view.setCenter([20, 30])
  leftMap.view.setZoom(8)
  session.selectImage('left', image)
  session.selectImage('right', secondImage)
  await session.setMode('wipe')
  session.setWipeRatio(25)

  session.reset()

  assert.equal(session.view.value.left.selectedImage, null)
  assert.equal(session.view.value.right.selectedImage, null)
  assert.equal(leftMap.layers.length, 0)
  assert.equal(rightMap.layers.length, 0)
  assert.deepEqual(leftMap.view.center, defaultCenter)
  assert.deepEqual(rightMap.view.center, defaultCenter)
  assert.equal(leftMap.view.zoom, defaultZoom)
  assert.equal(rightMap.view.zoom, defaultZoom)
  assert.deepEqual(session.view.value.comparisonCenter, defaultCenter)
  assert.equal(session.view.value.comparisonZoom, defaultZoom)
  assert.equal(session.view.value.mode, 'wipe')
  assert.equal(session.view.value.syncEnabled, true)
  assert.equal(session.view.value.wipeRatio, 25)
})

test('detach 后会保留选择但解绑同步监听，重新挂载可恢复并重新对齐', () => {
  const session = createCompareSession()
  const leftMap = fakeMap()
  const rightMap = fakeMap()
  session.attachMap('left', leftMap)
  session.attachMap('right', rightMap)
  session.selectImage('right', secondImage)
  session.setSyncEnabled(true)
  const detachedCenter = [...rightMap.view.center]

  session.detachMap('right')
  leftMap.view.setCenter([30, 40])
  leftMap.view.setZoom(6)
  assert.deepEqual(rightMap.view.center, detachedCenter)
  assert.equal(session.view.value.right.map, null)
  assert.equal(session.view.value.right.selectedImage, secondImage)

  session.attachMap('right', rightMap)
  assert.equal(rightMap.layers.length, 1)
  assert.deepEqual(rightMap.view.center, [30, 40])
  assert.equal(rightMap.view.zoom, 6)
})

test('detach 左图后右图继续维护共享视角，重挂左图时由右图对齐且不重复 fit', () => {
  const session = createCompareSession()
  const oldLeftMap = fakeMap()
  const rightMap = fakeMap()
  const newLeftMap = fakeMap()
  session.attachMap('left', oldLeftMap)
  session.attachMap('right', rightMap)
  session.selectImage('left', image)
  session.setSyncEnabled(true)

  session.detachMap('left')
  rightMap.view.setCenter([30, 40])
  rightMap.view.setZoom(6)
  assert.deepEqual(session.view.value.comparisonCenter, [30, 40])
  assert.equal(session.view.value.comparisonZoom, 6)

  session.attachMap('left', newLeftMap)
  assert.equal(newLeftMap.layers.length, 1)
  assert.equal(newLeftMap.fitCalls.length, 0)
  assert.deepEqual(newLeftMap.view.center, [30, 40])
  assert.equal(newLeftMap.view.zoom, 6)
  assert.deepEqual(rightMap.view.center, [30, 40])
  assert.equal(rightMap.view.zoom, 6)
})

test('destroy 会解绑监听、移除业务层并拒绝后续会话变更', () => {
  const session = createCompareSession()
  const leftMap = fakeMap()
  const rightMap = fakeMap()
  session.attachMap('left', leftMap)
  session.attachMap('right', rightMap)
  session.selectImage('left', image)
  session.selectImage('right', secondImage)
  session.setSyncEnabled(true)
  rightMap.view.setCenter([5, 6])
  const rightCenterBeforeDestroy = [...rightMap.view.center]

  session.destroy()
  assert.equal(leftMap.layers.length, 0)
  assert.equal(rightMap.layers.length, 0)
  assert.equal(session.view.value.left.map, null)
  assert.equal(session.view.value.right.map, null)
  assert.equal(session.view.value.left.selectedImage, null)
  assert.equal(session.view.value.right.selectedImage, null)

  leftMap.view.setCenter([70, 80])
  assert.deepEqual(rightMap.view.center, rightCenterBeforeDestroy)
  assert.throws(() => session.setMode('wipe'), /销毁/)
})
