import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createSSRApp, h, nextTick } from 'vue'
import { createPinia, disposePinia } from 'pinia'
import { createPersistedState } from 'pinia-plugin-persistedstate'
import { RouterView } from 'vue-router'
import {
  BaseOlMap, clickButton, ElMessageBox, errors, fillInput, find, mountPage, password,
  registrationError, request, useMapViewStore, useUsersStore,
} from '../support/accountPage.mjs'
import { installTestStorage } from '../support/webStorage.mjs'

const scenes = [
  'databasePreview', 'identification', 'identificationHistory',
  'change', 'changeHistory', 'compareLeft', 'compareRight',
]
const saved = { center: [11000, 22000], zoom: 8 }
const first = { id: 8, username: 'First', telNum: '13800000002', is_admin: false, phone_verified: true }
const second = { id: 9, username: 'Second', telNum: '13900000003', is_admin: false, phone_verified: true }

const mapPath = '/session-map-test'
function createMapRoute(activeMaps) {
  return {
    path: mapPath,
    component: {
      render: () => h('div', scenes.map(scene => h(BaseOlMap, {
        key: scene,
        scene,
        viewKey: scene,
        onReady: map => activeMaps.set(scene, map),
      }))),
    },
  }
}

function position(map, center, zoom) {
  map.getView().setCenter(center)
  map.getView().setZoom(zoom)
  map.dispatchEvent('moveend')
}

test('T03/T04 七个场景各自恢复视角，退出再登录后旧地图的迟到保存无效', async context => {
  ElMessageBox.confirm = async () => {}
  const activeMaps = new Map()
  const { root, router, pinia, store } = await mountPage(context, RouterView, mapPath, config => {
    if (config.url === '/users/logout') {
      assert.equal(config.headers.Authorization, 'Bearer first-token')
      return null
    }
    if (config.url === '/users/login') {
      assert.deepEqual(JSON.parse(config.data), { telNum: second.telNum, password })
      return { token: 'second-token', userInfo: second }
    }
    assert.equal(config.url, '/users/info')
    return config.headers.Authorization === 'Bearer first-token' ? first : second
  }, { token: 'first-token', userInfo: first }, [createMapRoute(activeMaps)])
  const maps = useMapViewStore(pinia)
  for (const [index, scene] of scenes.entries()) {
    const map = activeMaps.get(scene)
    map.dispatchEvent('moveend')
    assert.equal(maps.getView(scene), null, scene)
    position(map, [index + 10000, index + 20000], index + 5)
  }
  await router.push('/database')
  await router.push(mapPath)
  const staleMoves = []
  for (const [index, scene] of scenes.entries()) {
    const map = activeMaps.get(scene)
    assert.deepEqual(map.getView().getCenter(), [index + 10000, index + 20000], scene)
    assert.equal(map.getView().getZoom(), index + 5, scene)
    assert.equal(maps.getView(scene, 'another-result'), null, scene)
    staleMoves.push(map.getListeners('moveend')[0])
    map.getView().setCenter([100000, 200000])
  }

  find(root, node => node.tag === 'el-dropdown').onCommand('logout')
  await setImmediate()
  assert.equal(router.currentRoute.value.name, 'Login')
  assert.equal(store.token, null)
  for (const scene of scenes) assert.equal(maps.getView(scene), null, scene)

  await fillInput(root, node => node.placeholder === '请输入手机号', second.telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', password)
  await clickButton(root, '登录')
  assert.equal(router.currentRoute.value.path, '/database')
  assert.deepEqual(store.userInfo, second)
  for (const save of staleMoves) save()
  for (const scene of scenes) assert.equal(maps.getView(scene), null, scene)

  await router.push(mapPath)
  for (const scene of scenes) {
    const map = activeMaps.get(scene)
    assert.deepEqual(map.getView().getCenter(), [0, 0], scene)
    assert.equal(map.getView().getZoom(), 4, scene)
    position(map, [33000, 44000], 9)
    assert.deepEqual(maps.getView(scene), { center: [33000, 44000], zoom: 9 }, scene)
  }
})

test('T04-05 切换账号后旧页面请求不能交付成功结果或干扰新会话', async context => {
  const oldResult = Promise.withResolvers()
  const oldExpiry = Promise.withResolvers()
  let oldExpiryConfig
  let profile = first
  const activeMaps = new Map()
  const { store, router, pinia } = await mountPage(context, RouterView, mapPath, config => {
    if (config.url === '/images') return oldResult.promise
    if (config.url === '/models/list') {
      oldExpiryConfig = config
      return oldExpiry.promise
    }
    assert.equal(config.url, '/users/info')
    return profile
  }, { token: 'same-token', userInfo: first }, [createMapRoute(activeMaps)])
  await setImmediate()
  const maps = useMapViewStore(pinia)
  for (const map of activeMaps.values()) position(map, saved.center, saved.zoom)
  const stalePage = assert.rejects(request.get('/images'), { code: 'ERR_CANCELED' })
  const staleExpiry = assert.rejects(request.get('/models/list'), { code: 'ERR_CANCELED' })
  assert.equal(oldExpiryConfig.headers.Authorization, 'Bearer same-token')

  profile = second
  store.startSession({ token: 'same-token', userInfo: second }, store.sessionVersion)
  for (const map of activeMaps.values()) position(map, [100000, 200000], 10)
  oldResult.resolve({ items: [{ id: 1 }], total: 1 })
  oldExpiry.reject(registrationError(oldExpiryConfig, 401, '登录过期'))
  await Promise.all([stalePage, staleExpiry])
  assert.equal(router.currentRoute.value.path, mapPath)
  assert.deepEqual(store.userInfo, second)
  for (const scene of scenes) assert.equal(maps.getView(scene), null, scene)
  assert.equal(errors.length, 0)
})

test('旧标签的资料回包和过期清理只影响该标签，保留另一标签刚登录的会话', async context => {
  const { storage } = installTestStorage(context)
  function openTab() {
    const pinia = createPinia().use(createPersistedState({ storage }))
    createSSRApp({}).use(pinia)
    context.after(() => disposePinia(pinia))
    return useUsersStore(pinia)
  }
  const freshTab = openTab()
  freshTab.startSession({ token: 'old-token', userInfo: first }, freshTab.sessionVersion)
  await nextTick()
  const expiredTab = openTab()
  const expiredVersion = expiredTab.sessionVersion
  assert.equal(expiredTab.token, 'old-token')

  freshTab.endSession(freshTab.sessionVersion)
  freshTab.startSession({ token: 'new-token', userInfo: second }, freshTab.sessionVersion)
  await nextTick()
  expiredTab.updateProfile({ ...first, username: '旧标签最后一次查询' }, expiredVersion)
  await nextTick()
  assert.equal(openTab().token, 'new-token')
  assert.equal(expiredTab.endSession(expiredVersion), true)
  await nextTick()
  assert.equal(expiredTab.token, null)
  assert.equal(expiredTab.userInfo, null)
  assert.equal(expiredTab.sessionVersion, expiredVersion + 1)
  const reopened = openTab()
  assert.equal(reopened.token, 'new-token')
  assert.deepEqual(reopened.userInfo, second)
  assert.equal(reopened.endSession(reopened.sessionVersion), true)
  await nextTick()
  assert.equal(openTab().token, null)
})
