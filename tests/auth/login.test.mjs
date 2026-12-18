import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import {
  fillInput,
  clickButton,
  mountPage,
  legacyPassword,
  Login,
} from '../support/accountPage.mjs'

test('未验证账号无需验证码，原样提交旧密码并保留登录身份和验证状态', async context => {
  const payload = { telNum: '13800000002', password: legacyPassword }
  const userInfo = { id: 8, username: '测试管理员', telNum: payload.telNum, is_admin: true, phone_verified: false }
  const requests = []
  const { root, router, store } = await mountPage(context, Login, '/login', config => {
    requests.push([config.url, config.params, JSON.parse(config.data)])
    return { token: 'login-token', userInfo }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', payload.telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', payload.password)
  await clickButton(root, '登录')

  assert.deepEqual(requests, [['/users/login', undefined, payload]])
  assert.equal(store.token, 'login-token')
  assert.deepEqual(store.userInfo, userInfo)
  assert.equal(router.currentRoute.value.path, '/')
})

test('登录接口返回无效身份时不保存会话', async context => {
  const telNum = '13800000002'
  const { root, router, storage, store } = await mountPage(context, Login, '/login', () => ({
    token: 'bad-login',
    userInfo: { id: 8, username: '普通用户', telNum, is_admin: 'false', phone_verified: true },
  }))

  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', legacyPassword)
  await clickButton(root, '登录')
  assert.equal(router.currentRoute.value.name, 'Login')
  assert.equal(store.token, null)
  assert.equal(storage.get('users'), undefined)
})

test('T04-01 提交登录后进入找回密码，迟到的登录响应不能建立会话或跳转', async context => {
  const payload = { telNum: '13800000002', password: legacyPassword }
  const pending = Promise.withResolvers()
  const requests = []
  const { root, router, store, storage } = await mountPage(context, Login, '/login', config => {
    requests.push([config.url, JSON.parse(config.data)])
    return pending.promise
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', payload.telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', payload.password)
  await clickButton(root, '登录')
  assert.deepEqual(requests, [['/users/login', payload]])
  await clickButton(root, '忘记密码？')
  assert.equal(router.currentRoute.value.name, 'ForgotPassword')

  pending.resolve({
    token: 'late-login',
    userInfo: { id: 8, username: '旧用户', telNum: payload.telNum, is_admin: true, phone_verified: false },
  })
  await setImmediate()
  assert.equal(store.token, null)
  assert.equal(store.userInfo, null)
  assert.equal(storage.get('users'), undefined)
  assert.equal(router.currentRoute.value.name, 'ForgotPassword')
})

test('T04-01 找回密码导航尚未完成时也丢弃旧登录成功响应', async context => {
  const payload = { telNum: '13800000002', password: legacyPassword }
  const login = Promise.withResolvers()
  const navigation = Promise.withResolvers()
  const { root, router, store } = await mountPage(context, Login, '/login', () => login.promise)
  router.beforeResolve(to => {
    if (to.name === 'ForgotPassword') return navigation.promise
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', payload.telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', payload.password)
  await clickButton(root, '登录')
  await clickButton(root, '忘记密码？')
  assert.equal(router.currentRoute.value.name, 'Login')

  login.resolve({
    token: 'late-login',
    userInfo: { id: 8, username: '旧用户', telNum: payload.telNum, is_admin: true, phone_verified: false },
  })
  await setImmediate()
  assert.equal(store.token, null)
  assert.equal(router.currentRoute.value.name, 'Login')

  navigation.resolve()
  await setImmediate()
  assert.equal(router.currentRoute.value.name, 'ForgotPassword')
})

test('T04-01 找回页面加载期间再次提交，卸载后仍不能建立会话', async context => {
  const telNum = '13800000002'
  const pending = Promise.withResolvers()
  const navigation = Promise.withResolvers()
  let requests = 0
  const { root, router, store } = await mountPage(context, Login, '/login', () => {
    requests++
    return pending.promise
  })
  router.beforeResolve(to => {
    if (to.name === 'ForgotPassword') return navigation.promise
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', legacyPassword)
  await clickButton(root, '登录')
  await clickButton(root, '忘记密码？')
  assert.equal(router.currentRoute.value.name, 'Login')
  await clickButton(root, '登录')
  assert.equal(requests, 1)

  navigation.resolve()
  await setImmediate()
  assert.equal(router.currentRoute.value.name, 'ForgotPassword')
  pending.resolve({
    token: 'late-login',
    userInfo: { id: 8, username: '旧用户', telNum, is_admin: false, phone_verified: true },
  })
  await setImmediate()
  assert.equal(store.token, null)
  assert.equal(router.currentRoute.value.name, 'ForgotPassword')
})

test('T04-01 找回密码导航被拦截时可以留在登录页重新提交', async context => {
  const telNum = '13800000002'
  const userInfo = { id: 8, username: '管理员', telNum, is_admin: true, phone_verified: true }
  const { root, router, store } = await mountPage(context, Login, '/login', () => ({ token: 'current-token', userInfo }))
  router.beforeResolve(to => to.name !== 'ForgotPassword')

  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', legacyPassword)
  await clickButton(root, '忘记密码？')
  assert.equal(router.currentRoute.value.name, 'Login')
  await clickButton(root, '登录')
  assert.equal(router.currentRoute.value.path, '/')
  assert.equal(store.token, 'current-token')
})
