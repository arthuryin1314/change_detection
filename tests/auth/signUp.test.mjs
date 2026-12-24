import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { nextTick } from 'vue'
import {
  textContent,
  find,
  fillInput,
  fillRegistrationCode,
  clickButton,
  mountPage,
  password,
  registrationError,
  newPasswordHint,
  SignUp,
  ElMessageBox,
} from '../support/accountPage.mjs'

async function fillSignUp(root, { name, telNum, password, confirmPassword = password }) {
  await fillInput(root, node => node.placeholder === '请输入用户名', name)
  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', password)
  await fillInput(root, node => node.placeholder === '请再次输入密码', confirmPassword)
}

test('注册在填完后仍显示用户名限制，可以修正并提交去除首尾空格的 50 字符用户名', async context => {
  const telNum = '13800000001'
  const name = '图'.repeat(49) + '🌏'
  const requests = []
  const { root } = await mountPage(context, SignUp, '/signup', config => {
    if (config.url === '/users/register/sms') {
      return { request_id: 'signup-code', masked_phone: '138****0001', sign: '测试签名', retry_after: 0 }
    }
    requests.push(JSON.parse(config.data))
    return { token: 'register-token', userInfo: { id: 7, username: name, telNum, is_admin: false, phone_verified: true } }
  })

  await fillSignUp(root, { name: name + '甲', telNum, password })
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '123456')
  await clickButton(root, '注册完成')
  assert.deepEqual(requests, [])
  const invalid = find(root, node => typeof node.class === 'string' && node.class.includes('is-error'))
  assert.ok(find(invalid, node => node.tag === 'input' && node.placeholder === '请输入用户名'))

  await fillInput(root, node => node.placeholder === '请输入用户名', ' ' + name + ' ')
  assert.match(textContent(root), /1～50 个字符/)
  await clickButton(root, '注册完成')
  assert.deepEqual(requests, [{ name, telNum, password, is_admin: false, request_id: 'signup-code', code: '123456' }])
})

test('注册发码校验手机号，显示响应中的脱敏号码和签名，并按服务端时间恢复重发', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const requests = []
  const { root } = await mountPage(context, SignUp, '/signup', config => {
    requests.push([config.method, config.url, config.params, JSON.parse(config.data)])
    return { request_id: 'sms-request', masked_phone: '138****5678', sign: '测试签名', retry_after: 2 }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', '12012345678')
  await clickButton(root, '获取验证码')
  assert.deepEqual(requests, [])
  const invalid = find(root, node => typeof node.class === 'string' && node.class.includes('is-error'))
  assert.ok(find(invalid, node => node.tag === 'input' && node.placeholder === '请输入手机号'))

  await fillInput(root, node => node.placeholder === '请输入手机号', '13812345678')
  await clickButton(root, '获取验证码')
  assert.deepEqual(requests, [['post', '/users/register/sms', undefined, { telNum: '13812345678' }]])
  assert.match(textContent(root), /验证码已发送至 138\*\*\*\*5678，请留意【测试签名】发送的短信。/)
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '2 秒后重发').disabled, true)
  context.mock.timers.tick(1000)
  await nextTick()
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '1 秒后重发').disabled, true)
  context.mock.timers.tick(1000)
  await nextTick()
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '重新获取').disabled, false)
})

test('发送期间可改号，切回原号码也不会恢复旧请求的状态', async context => {
  let finishOldSend
  const oldSend = new Promise(resolve => { finishOldSend = resolve })
  const phones = []
  const { root } = await mountPage(context, SignUp, '/signup', config => {
    assert.equal(config.url, '/users/register/sms')
    const phone = JSON.parse(config.data).telNum
    phones.push(phone)
    if (phones.length === 1) return oldSend
    return { request_id: 'sms-current', masked_phone: '138****0002', sign: '本次签名', retry_after: 9 }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000002')
  await clickButton(root, '获取验证码')
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '获取验证码').disabled, true)
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '123456')
  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000003')
  await nextTick()
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '')
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '获取验证码').disabled, false)

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000002')
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '654321')
  finishOldSend({ request_id: 'sms-stale', masked_phone: '138****0002', sign: '旧签名', retry_after: 99 })
  await setImmediate()
  await nextTick()
  assert.deepEqual(phones, ['13800000002', '13800000002'])
  assert.match(textContent(root), /本次签名/)
  assert.doesNotMatch(textContent(root), /旧签名|99 秒/)
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '654321')
})

test('频控拒绝重发时提示等待并保留原验证码，真正的重发失败后清空旧请求再恢复重试', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  let sends = 0
  const { root } = await mountPage(context, SignUp, '/signup', config => {
    assert.equal(config.url, '/users/register/sms')
    sends += 1
    if (sends === 2) {
      throw registrationError(config, 429, '请等待倒计时结束后重试', { error_code: 'wait', retry_after: 2 })
    }
    if (sends === 3) {
      throw registrationError(config, 503, '短信验证暂时不可用，请稍后重试', { error_code: 'unavailable', retry_after: 1 })
    }
    return { request_id: `sms-${sends}`, masked_phone: '138****0001', sign: '测试签名', retry_after: 0 }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000001')
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '012345')
  await clickButton(root, '重新获取')
  assert.match(textContent(root), /请等待倒计时结束后重试/)
  assert.match(textContent(root), /验证码已发送至/)
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '012345')
  await clickButton(root, '2 秒后重发')
  assert.equal(sends, 2)
  context.mock.timers.tick(2000)
  await nextTick()
  assert.doesNotMatch(textContent(root), /请等待倒计时结束后重试/)
  await clickButton(root, '重新获取')
  assert.match(textContent(root), /短信验证暂时不可用，请稍后重试/)
  assert.doesNotMatch(textContent(root), /验证码已发送至/)
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '')
  await clickButton(root, '1 秒后重发')
  assert.equal(sends, 3)
  context.mock.timers.tick(1000)
  await nextTick()
  assert.match(textContent(root), /短信验证暂时不可用，请稍后重试/)
  await clickButton(root, '重新获取')
  assert.equal(sends, 4)
  assert.match(textContent(root), /验证码已发送至/)
  assert.doesNotMatch(textContent(root), /短信验证暂时不可用/)
})

test('真实注册表单拒绝不符合新密码规则或确认不一致，并持续显示规则', async context => {
  const requests = []
  const { root, router } = await mountPage(context, SignUp, '/signup', config => {
    if (config.url === '/users/register/sms') {
      return { request_id: 'sms-request', masked_phone: '138****0001', sign: '测试签名', retry_after: 0 }
    }
    requests.push(config.url)
    return {}
  })

  assert.ok(textContent(root).includes(newPasswordHint))
  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000001')
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '012345')
  for (const [password, confirmPassword, invalidField] of [
    ['a1!' + 'b'.repeat(18), undefined, '请输入密码'],
    ['a1!bc', undefined, '请输入密码'],
    ['abcdef', undefined, '请输入密码'],
    ['123456', undefined, '请输入密码'],
    ['abcdef1', 'abcdef2', '请再次输入密码'],
  ]) {
    await fillSignUp(root, { name: '测试用户', telNum: '13800000001', password, confirmPassword })
    await clickButton(root, '注册完成')
    assert.deepEqual(requests, [], `应拦截 ${password.length} 位的当前测试样本`)
    assert.equal(router.currentRoute.value.path, '/signup')
    const invalid = find(root, node => typeof node.class === 'string' && node.class.includes('is-error'))
    assert.ok(find(invalid, node => node.tag === 'input' && node.placeholder === invalidField))
    assert.ok(textContent(root).includes(newPasswordHint))
  }
})

for (const [label, password] of [
  ['6 位全小写字母和数字', 'abcde1'],
  ['20 位全大写字母和数字', 'A'.repeat(19) + '1'],
  ['含扩展 Unicode 字符的 20 位密码', 'a1' + '😀'.repeat(18)],
]) {
  test(`真实注册表单接受${label}，确认密码不随请求提交`, async context => {
    const payload = { name: '测试用户', telNum: '13800000001', password, is_admin: false }
    const requests = []
    const { root } = await mountPage(context, SignUp, '/signup', config => {
      if (config.url === '/users/register/sms') {
        return { request_id: 'sms-request', masked_phone: '138****0001', sign: '测试签名', retry_after: 0 }
      }
      requests.push([config.url, JSON.parse(config.data)])
      return {}
    })

    await fillSignUp(root, payload)
    await clickButton(root, '获取验证码')
    await fillRegistrationCode(root, '012345')
    await clickButton(root, '注册完成')

    assert.deepEqual(requests, [['/users/register', { ...payload, request_id: 'sms-request', code: '012345' }]])
  })
}

test('注册需要当前手机号的短信请求及六位验证码，默认以普通用户自动登录', async context => {
  const payload = { name: '测试用户', telNum: '13800000001', password, is_admin: false }
  const userInfo = { id: 7, username: '测试用户', telNum: payload.telNum, is_admin: false, phone_verified: true }
  const requests = []
  const { root, router, storage, store } = await mountPage(context, SignUp, '/signup', config => {
    if (config.url === '/users/register/sms') {
      return { request_id: 'sms-request', masked_phone: '138****0001', sign: '测试签名', retry_after: 2 }
    }
    requests.push([config.url, config.params, JSON.parse(config.data)])
    return { token: 'registration-token', userInfo }
  })

  await fillSignUp(root, payload)
  await fillRegistrationCode(root, '012345')
  await clickButton(root, '注册完成')
  assert.match(textContent(root), /请先获取短信验证码/)
  assert.deepEqual(requests, [])

  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '01234x')
  await clickButton(root, '注册完成')
  assert.match(textContent(root), /请输入 6 位数字验证码/)
  assert.deepEqual(requests, [])

  await fillRegistrationCode(root, '012345')
  await clickButton(root, '注册完成')

  assert.deepEqual(requests, [['/users/register', undefined, { ...payload, request_id: 'sms-request', code: '012345' }]])
  assert.equal(store.token, 'registration-token')
  assert.deepEqual(store.userInfo, userInfo)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: 'registration-token', userInfo })
  assert.equal(router.currentRoute.value.fullPath, '/')
})

test('验证码输错时可用原请求纠正，已消费失败时须重新发码才能注册', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const payload = { name: '测试用户', telNum: '13800000001', password, is_admin: false }
  const userInfo = { id: 7, username: '测试用户', telNum: payload.telNum, is_admin: false, phone_verified: true }
  const submissions = []
  let sends = 0
  let failFirstAttempt
  const firstAttempt = new Promise((_, reject) => { failFirstAttempt = reject })
  let firstConfig
  const { root, router, store } = await mountPage(context, SignUp, '/signup', config => {
    if (config.url === '/users/register/sms') {
      sends += 1
      return { request_id: `sms-${sends}`, masked_phone: '138****0001', sign: '测试签名', retry_after: 1 }
    }
    const { request_id, code } = JSON.parse(config.data)
    submissions.push([request_id, code])
    if (submissions.length === 1) {
      firstConfig = config
      return firstAttempt
    }
    if (submissions.length === 2) {
      throw registrationError(config, 500, '系统出现故障，请联系开发人员', { error_code: 'reapply' })
    }
    return { token: 'registration-token', userInfo }
  })

  await fillSignUp(root, payload)
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '111111')
  await clickButton(root, '注册完成')
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '注册完成').disabled, true)
  await clickButton(root, '注册完成')
  assert.deepEqual(submissions, [['sms-1', '111111']])
  failFirstAttempt(registrationError(firstConfig, 400, '验证码不正确，请核对后重试', { error_code: 'incorrect_code' }))
  await setImmediate()
  await nextTick()
  assert.match(textContent(root), /验证码不正确，请核对后重试/)
  assert.ok(textContent(root).includes(newPasswordHint))
  assert.equal(store.token, null)

  await fillRegistrationCode(root, '222222')
  await clickButton(root, '注册完成')
  assert.deepEqual(submissions, [['sms-1', '111111'], ['sms-1', '222222']])
  assert.match(textContent(root), /系统出现故障，请联系开发人员。如需再次提交，请重新获取短信验证码。/)
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '')
  assert.doesNotMatch(textContent(root), /验证码已发送至/)
  await fillRegistrationCode(root, '222222')
  await clickButton(root, '注册完成')
  assert.equal(submissions.length, 2)
  assert.equal(router.currentRoute.value.path, '/signup')

  context.mock.timers.tick(1000)
  await nextTick()
  await clickButton(root, '重新获取')
  await fillRegistrationCode(root, '333333')
  await clickButton(root, '注册完成')
  assert.deepEqual(submissions.at(-1), ['sms-2', '333333'])
  assert.deepEqual(store.userInfo, userInfo)
  assert.equal(router.currentRoute.value.path, '/')
})

test('提交后离开注册页，迟到的成功响应不会写入会话或覆盖新页面', async context => {
  const payload = { name: '测试用户', telNum: '13800000001', password, is_admin: false }
  let finishRegistration
  const pendingRegistration = new Promise(resolve => { finishRegistration = resolve })
  const { root, router, storage, store } = await mountPage(context, SignUp, '/signup', config => {
    if (config.url === '/users/register/sms') {
      return { request_id: 'sms-request', masked_phone: '138****0001', sign: '测试签名', retry_after: 0 }
    }
    assert.equal(config.url, '/users/register')
    return pendingRegistration
  })

  await fillSignUp(root, payload)
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '012345')
  await clickButton(root, '注册完成')
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '注册完成').disabled, true)
  assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === '重新获取').disabled, true)
  await router.push('/login')
  await nextTick()
  finishRegistration({
    token: 'registration-token',
    userInfo: { id: 7, username: '测试用户', telNum: payload.telNum, is_admin: false, phone_verified: true },
  })
  await setImmediate()

  assert.equal(store.token, null)
  assert.equal(storage.get('users'), undefined)
  assert.equal(router.currentRoute.value.path, '/login')
})

test('注册成功后首页仍在加载时，旧注册页不能重发验证码或再次注册', async context => {
  const telNum = '13800000001'
  const navigation = Promise.withResolvers()
  const requests = []
  const { root, router } = await mountPage(context, SignUp, '/signup', config => {
    requests.push(config.url)
    if (config.url === '/users/register/sms') {
      return { request_id: 'sms-request', masked_phone: '138****0001', sign: '测试签名', retry_after: 0 }
    }
    return {
      token: 'registration-token',
      userInfo: { id: 7, username: '测试用户', telNum, is_admin: false, phone_verified: true },
    }
  })
  router.beforeResolve(to => {
    if (to.path === '/') return navigation.promise
  })

  await fillSignUp(root, { name: '测试用户', telNum, password })
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '012345')
  await clickButton(root, '注册完成')
  assert.equal(router.currentRoute.value.path, '/signup')
  await clickButton(root, '获取验证码')
  await clickButton(root, '注册完成')
  assert.deepEqual(requests, ['/users/register/sms', '/users/register'])

  navigation.resolve()
  await setImmediate()
  assert.equal(router.currentRoute.value.path, '/')
})

test('管理员注册取消或关闭后恢复普通用户并保留表单，重新选择并确认后才注册', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const decision = Promise.withResolvers()
  ElMessageBox.confirm = context.mock.fn(() => decision.promise)
  context.after(() => { delete ElMessageBox.confirm })
  const payload = { name: '测试管理员', telNum: '13800000002', password, is_admin: true }
  const userInfo = { id: 8, username: '测试管理员', telNum: payload.telNum, is_admin: true, phone_verified: true }
  const requests = []
  const { root, router, store } = await mountPage(context, SignUp, '/signup', config => {
    if (config.url === '/users/register/sms') {
      return { request_id: 'admin-sms-request', masked_phone: '138****0002', sign: '测试签名', retry_after: 60 }
    }
    requests.push([config.url, JSON.parse(config.data)])
    return { token: 'admin-registration-token', userInfo }
  })

  const ordinaryLabel = find(root, node => node.tag === 'label' && textContent(node).trim() === '普通用户')
  const adminLabel = find(root, node => node.tag === 'label' && textContent(node).trim() === '成为管理员')
  const ordinaryRadio = find(ordinaryLabel, node => node.type === 'radio')
  const adminRadio = find(adminLabel, node => node.type === 'radio')
  assert.equal(ordinaryRadio.checked, true)
  assert.equal(adminRadio.checked, false)
  adminRadio.listeners.change()
  await nextTick()
  assert.equal(ordinaryRadio.checked, false)
  assert.equal(adminRadio.checked, true)

  await fillSignUp(root, payload)
  await clickButton(root, '获取验证码')
  await clickButton(root, '注册完成')
  assert.equal(ElMessageBox.confirm.mock.callCount(), 0)
  await fillRegistrationCode(root, '012345')
  for (const action of ['cancel', 'close']) {
    ElMessageBox.confirm.mock.mockImplementationOnce(() => Promise.reject(action))
    await clickButton(root, '注册完成')
    assert.deepEqual(requests, [])
    assert.equal(router.currentRoute.value.path, '/signup')
    assert.equal(ordinaryRadio.checked, true)
    assert.equal(adminRadio.checked, false)
    adminRadio.listeners.change()
    await nextTick()
  }
  context.mock.timers.tick(1000)
  await clickButton(root, '注册完成')
  assert.match(textContent(root), /59 秒后重发/)
  assert.equal(ElMessageBox.confirm.mock.callCount(), 3)
  assert.equal(ElMessageBox.confirm.mock.calls.at(-1).arguments[0], '确定注册为管理员吗？你将能管理模型，并能将普通用户升级为管理员。')
  assert.deepEqual(requests, [])
  decision.resolve('confirm')
  await setImmediate()

  assert.deepEqual(requests, [['/users/register', { ...payload, request_id: 'admin-sms-request', code: '012345' }]])
  assert.equal(store.token, 'admin-registration-token')
  assert.deepEqual(store.userInfo, userInfo)
  assert.equal(router.currentRoute.value.path, '/')
})
