import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { RouterView } from 'vue-router'
import {
  clickButton, ElMessageBox, errors, fillInput, find, mountPage, password,
  registrationError, request, useMapViewStore,
} from '../support/accountPage.mjs'

const scenes = [
  'databasePreview', 'identification', 'identificationHistory',
  'change', 'changeHistory', 'compareLeft', 'compareRight',
]
const saved = { center: [11, 22], zoom: 8 }
const first = { id: 8, username: 'First', telNum: '13800000002', is_admin: false, phone_verified: true }
const second = { id: 9, username: 'Second', telNum: '13900000003', is_admin: false, phone_verified: true }

test('T04-05 A 退出再登录 B，七个地图视图均清空且旧页面迟到保存无效', async context => {
  ElMessageBox.confirm = async () => {}
  const { root, router, pinia, store } = await mountPage(context, RouterView, '/database', config => {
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
  }, { token: 'first-token', userInfo: first })
  const maps = useMapViewStore(pinia)
  const outgoingViews = maps.viewVersion
  for (const scene of scenes) {
    maps.saveView(scene, saved, outgoingViews)
    assert.deepEqual(maps.getView(scene), saved)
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
  for (const scene of scenes) {
    maps.saveView(scene, saved, outgoingViews)
    assert.equal(maps.getView(scene), null, scene)
    maps.saveView(scene, { center: [33, 44], zoom: 9 }, maps.viewVersion)
    assert.deepEqual(maps.getView(scene), { center: [33, 44], zoom: 9 }, scene)
  }
})

test('T04-05 切换账号后旧页面请求不能交付成功结果或干扰新会话', async context => {
  const oldResult = Promise.withResolvers()
  const oldExpiry = Promise.withResolvers()
  let oldExpiryConfig
  let profile = first
  const { store, router, pinia } = await mountPage(context, RouterView, '/database', config => {
    if (config.url === '/images') return oldResult.promise
    if (config.url === '/models/list') {
      oldExpiryConfig = config
      return oldExpiry.promise
    }
    assert.equal(config.url, '/users/info')
    return profile
  }, { token: 'same-token', userInfo: first })
  await setImmediate()
  const maps = useMapViewStore(pinia)
  maps.saveView('databasePreview', saved, maps.viewVersion)
  const stalePage = assert.rejects(request.get('/images'), { code: 'ERR_CANCELED' })
  const staleExpiry = assert.rejects(request.get('/models/list'), { code: 'ERR_CANCELED' })
  assert.equal(oldExpiryConfig.headers.Authorization, 'Bearer same-token')

  profile = second
  store.startSession({ token: 'same-token', userInfo: second }, store.sessionVersion)
  oldResult.resolve({ items: [{ id: 1 }], total: 1 })
  oldExpiry.reject(registrationError(oldExpiryConfig, 401, '登录过期'))
  await Promise.all([stalePage, staleExpiry])
  assert.equal(router.currentRoute.value.path, '/database')
  assert.deepEqual(store.userInfo, second)
  assert.equal(maps.getView('databasePreview'), null)
  assert.equal(errors.length, 0)
})
