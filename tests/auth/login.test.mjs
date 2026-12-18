import assert from 'node:assert/strict'
import test from 'node:test'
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
