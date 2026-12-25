import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AxiosError } from 'axios'
import { setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import {
  descendants,
  textContent,
  find,
  fillInput,
  fillRegistrationCode,
  clickButton,
  mountPage,
  password,
  registrationError,
  newPasswordHint,
  Login,
  Layout,
  ForgotPassword,
  errors,
  request,
  bindRouter,
} from '../support/accountPage.mjs'

const recoverySmsReceipt = Object.freeze({
  request_id: 'sms-1', masked_phone: '138****0021', sign: '找回签名', retry_after: 0,
})
const recoveryAuthorization = Object.freeze({ reset_token: 'test-authorization', expires_in: 300 })

test('匿名用户从登录页打开找回密码，沿用可编辑号码并保留登录与注册入口', async context => {
  const { root, router } = await mountPage(context, Login, '/login', () => {
    assert.fail('打开找回密码无需请求 API')
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000021')
  for (const label of ['登录', '注册']) {
    assert.equal(find(root, node => node.tag === 'button' && textContent(node).trim() === label).disabled, false)
  }

  await clickButton(root, '忘记密码？')
  assert.equal(router.currentRoute.value.fullPath, '/forgot-password')
  const phone = find(root, node => node.tag === 'input' && node.placeholder === '请输入手机号')
  assert.equal(phone.value, '13800000021')
  assert.equal(phone.disabled, false)
  assert.match(textContent(root), /验证身份.*修改密码/)
  assert.match(textContent(root), /已绑定并验证的手机号/)
  assert.match(textContent(root), /11 位中国大陆手机号/)
  assert.match(textContent(root), /6 位数字验证码/)
})

test('找回密码只为格式正确的手机号发码，使用统一脱敏提示与服务端重发时间', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const requests = []
  const { root } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    requests.push([config.method, config.url, JSON.parse(config.data)])
    return { ...recoverySmsReceipt, request_id: 'recovery-sms', retry_after: 2 }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', '12000000021')
  await clickButton(root, '获取验证码')
  const invalid = find(root, node => typeof node.class === 'string' && node.class.includes('is-error'))
  assert.ok(find(invalid, node => node.tag === 'input' && node.placeholder === '请输入手机号'))
  assert.deepEqual(requests, [])

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000021')
  await clickButton(root, '获取验证码')
  assert.deepEqual(requests, [['post', '/users/resetPassword/sms', { telNum: '13800000021' }]])
  assert.match(textContent(root), /如果该手机号已绑定并验证，验证码已发送至 138\*\*\*\*0021，请留意【找回签名】发来的短信。/)
  await clickButton(root, '2 秒后重发')
  assert.equal(requests.length, 1)

  context.mock.timers.tick(2000)
  await nextTick()
  await clickButton(root, '重新获取')
  assert.equal(requests.length, 2)
})

test('找回密码先核验当前请求，输错可纠正，已消费的结果必须重新发码', async context => {
  const checks = []
  let sends = 0
  const { root, store, router } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    assert.equal(config.headers.Authorization, undefined)
    if (config.url === '/users/resetPassword/sms') {
      return { ...recoverySmsReceipt, request_id: `sms-${++sends}` }
    }
    assert.equal(config.url, '/users/resetPassword/verify')
    assert.equal(config.method, 'post')
    checks.push(JSON.parse(config.data))
    if (checks.length === 1) throw registrationError(config, 400, '验证码错误', { error_code: 'incorrect_code' })
    if (checks.length === 2) {
      throw registrationError(config, 500, '系统未能完成重置密码的手机验证，请联系开发人员', {
        error_code: 'reapply', reason_code: 'PASSWORD_RESET_VERIFICATION_INTERNAL_ERROR',
      })
    }
    return recoveryAuthorization
  }, { token: 'old-session', userInfo: { id: 1 } })

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000021')
  await clickButton(root, '下一步')
  assert.match(textContent(root), /请先获取短信验证码/)
  assert.equal(checks.length, 0)

  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, 'abc')
  await clickButton(root, '下一步')
  assert.match(textContent(root), /请输入 6 位数字验证码/)
  assert.equal(checks.length, 0)

  await fillRegistrationCode(root, '000001')
  await clickButton(root, '下一步')
  assert.match(textContent(root), /验证码错误/)
  await fillRegistrationCode(root, '000002')
  await clickButton(root, '下一步')
  assert.match(textContent(root), /系统未能完成重置密码的手机验证，请联系开发人员/)
  assert.equal(store.token, 'old-session')
  assert.equal(router.currentRoute.value.path, '/forgot-password')
  assert.deepEqual(errors, [])

  await fillRegistrationCode(root, '000002')
  await clickButton(root, '下一步')
  assert.equal(checks.length, 2)
  await clickButton(root, '重新获取')
  await fillRegistrationCode(root, '000003')
  await clickButton(root, '下一步')
  assert.deepEqual(checks, [
    { telNum: '13800000021', request_id: 'sms-1', code: '000001' },
    { telNum: '13800000021', request_id: 'sms-1', code: '000002' },
    { telNum: '13800000021', request_id: 'sms-2', code: '000003' },
  ])
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '修改密码')
})

async function verifyRecovery(root, phone = '13800000021') {
  await fillInput(root, node => node.placeholder === '请输入手机号', phone)
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '000003')
  await clickButton(root, '下一步')
}

async function fillResetPassword(root, password, confirmation = password) {
  await fillInput(root, node => node.placeholder === '请输入新密码', password)
  await fillInput(root, node => node.placeholder === '请再次输入新密码', confirmation)
}

test('找回密码校验两次输入并防止重复提交，仅保存成功后才能主动返回登录', async context => {
  const pending = Promise.withResolvers()
  const requests = []
  const { root, router, store, storage } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    if (config.url === '/users/resetPassword/sms') return recoverySmsReceipt
    if (config.url === '/users/resetPassword/verify') return recoveryAuthorization
    requests.push([config.method, config.url, JSON.parse(config.data)])
    return pending.promise
  })

  await verifyRecovery(root)
  assert.ok(textContent(root).includes(newPasswordHint))
  assert.match(textContent(root), /须与原密码不同/)
  assert.ok([...descendants(root)].every(node => node.placeholder !== '请输入原密码'))
  await fillResetPassword(root, 'abcde1', 'ABCDE1')
  await clickButton(root, '确认修改')
  assert.equal(requests.length, 0)

  const password = ' aB3!cD '
  await fillResetPassword(root, password)
  const first = find(root, node => node.tag === 'input' && node.placeholder === '请输入新密码')
  const second = find(root, node => node.tag === 'input' && node.placeholder === '请再次输入新密码')
  for (const [input, other] of [[first, second], [second, first]]) {
    const eye = find(input.parent, node => node.class?.includes('el-input__password'))
    assert.equal(input.type, 'password')
    eye.onClick(new MouseEvent('click'))
    await nextTick()
    assert.equal(input.type, 'text')
    assert.equal(other.type, 'password')
    eye.onClick(new MouseEvent('click'))
    await nextTick()
    assert.equal(input.type, 'password')
  }

  await clickButton(root, '确认修改')
  await clickButton(root, '确认修改')
  assert.deepEqual(requests, [
    ['put', '/users/resetPassword', { telNum: '13800000021', reset_token: 'test-authorization', password }],
  ])
  assert.doesNotMatch(textContent(root), /密码修改成功/)
  pending.resolve(null)
  await setImmediate()
  await nextTick()

  assert.match(textContent(root), /密码修改成功.*请使用新密码重新登录/)
  assert.equal(router.currentRoute.value.fullPath, '/forgot-password')
  assert.equal(store.token, null)
  assert.equal(storage.has('users'), false)
  await clickButton(root, '返回登录')
  assert.equal(router.currentRoute.value.fullPath, '/login')
  assert.equal(find(root, node => node.tag === 'input' && node.placeholder === '请输入密码').value, '')
})

test('找回密码收到非契约的 HTTP 200 回包时可重试，收到保存回执后才显示成功', async context => {
  const { root } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    if (config.url === '/users/resetPassword/sms') return recoverySmsReceipt
    assert.equal(config.url, '/users/resetPassword/verify')
    return recoveryAuthorization
  })
  const verifyAdapter = request.defaults.adapter
  const responses = [
    { data: '<!doctype html><title>Proxy</title>', contentType: 'text/html' },
    { data: { code: 200 }, contentType: 'application/json' },
    { data: 'null', contentType: 'application/json' },
    { data: { code: 200, data: false }, contentType: 'application/json' },
    { data: { code: 200, message: '密码重置成功，请重新登录', data: null }, contentType: 'application/json' },
  ]
  let saves = 0
  request.defaults.adapter = async config => {
    if (config.url !== '/users/resetPassword') return verifyAdapter(config)
    assert.equal(config.method, 'put')
    const { data, contentType } = responses[saves++]
    return { status: 200, data, headers: { 'content-type': contentType }, config }
  }

  await verifyRecovery(root)
  await fillResetPassword(root, 'Example1')
  for (let attempt = 1; attempt < responses.length; attempt += 1) {
    await clickButton(root, '确认修改')
    assert.equal(saves, attempt)
    assert.doesNotMatch(textContent(root), /密码修改成功/)
    assert.match(textContent(root), /暂时无法确认新密码是否已保存。请先返回登录页，用新密码尝试登录。/)
    assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '修改密码')
  }
  await clickButton(root, '确认修改')
  assert.equal(saves, responses.length)
  assert.match(textContent(root), /密码修改成功.*请使用新密码重新登录/)
})

test('找回授权从核验成功后独立计时，到期不退出已有登录，改号清除旧提示', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setTimeout', 'setInterval'] })
  const session = { token: 'current-session', userInfo: { id: 8, telNum: '13800000021' } }
  const { root, router, storage } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    if (config.url === '/users/resetPassword/sms') {
      return { ...recoverySmsReceipt, retry_after: 60 }
    }
    assert.equal(config.url, '/users/resetPassword/verify')
    return recoveryAuthorization
  }, session)

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000021')
  await clickButton(root, '获取验证码')
  context.mock.timers.tick(290_000)
  await fillRegistrationCode(root, '000003')
  await clickButton(root, '下一步')

  context.mock.timers.tick(11_000)
  await nextTick()
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '修改密码')
  await fillResetPassword(root, 'Example1')

  context.mock.timers.tick(289_000)
  await nextTick()
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '验证身份')
  assert.match(textContent(root), /验证码已过期，请重新获取验证码。/)
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '')
  assert.doesNotMatch(textContent(root), /请使用新密码重新登录/)
  assert.equal(router.currentRoute.value.path, '/forgot-password')
  assert.deepEqual(JSON.parse(storage.get('users')), session)
  assert.deepEqual(errors, [])
  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000022')
  await nextTick()
  assert.doesNotMatch(textContent(root), /验证码已过期/)
})

test('找回密码复用新密码长度、英文字母和数字规则，合规密码提交时保持原样', async context => {
  const submitted = []
  const { root } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    if (config.url === '/users/resetPassword/sms') return recoverySmsReceipt
    if (config.url === '/users/resetPassword/verify') return recoveryAuthorization
    submitted.push(JSON.parse(config.data).password)
    throw registrationError(config, 500, '修改密码暂未完成，请重试')
  })

  await verifyRecovery(root)
  for (const invalid of ['abcd1', 'Ab1' + '!'.repeat(18), 'abcdef!', '123456!']) {
    await fillResetPassword(root, invalid)
    await clickButton(root, '确认修改')
    assert.equal(submitted.length, 0)
  }

  const valid = ['abcde1', 'ABCDE1', 'Ab1' + '!'.repeat(17)]
  for (const password of valid) {
    await fillResetPassword(root, password)
    await clickButton(root, '确认修改')
  }
  assert.deepEqual(submitted, valid)
})

test('旧密码及网络失败可重试，服务端拒绝过期授权后须重新核验并保留登录', async context => {
  let sends = 0
  const submitted = []
  const session = { token: 'current-session', userInfo: { id: 8, telNum: '13800000021' } }
  const { root, router, storage } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    assert.equal(config.headers.Authorization, undefined)
    if (config.url === '/users/resetPassword/sms') {
      return { ...recoverySmsReceipt, request_id: `sms-${++sends}` }
    }
    if (config.url === '/users/resetPassword/verify') {
      return { ...recoveryAuthorization, reset_token: `test-authorization-${sends}` }
    }
    submitted.push(JSON.parse(config.data).reset_token)
    if (submitted.length === 1) {
      throw registrationError(config, 400, '新密码不能与旧密码相同', { error_code: 'INVALID_REQUEST', field: 'password' })
    }
    if (submitted.length === 2) throw new AxiosError('Network Error', 'ERR_NETWORK', config)
    if (submitted.length === 3) {
      throw registrationError(config, 400, '请重新获取短信验证码', { error_code: 'reapply' })
    }
    return null
  }, session)

  await verifyRecovery(root)
  await fillResetPassword(root, 'PreviousExample1')
  await clickButton(root, '确认修改')
  const invalid = find(root, node => typeof node.class === 'string' && node.class.includes('is-error'))
  assert.equal(find(invalid, node => node.tag === 'input' && node.placeholder === '请输入新密码').value, 'PreviousExample1')
  assert.equal(find(root, node => node.tag === 'input' && node.placeholder === '请再次输入新密码').value, 'PreviousExample1')
  assert.doesNotMatch(textContent(root), /密码修改成功/)
  await fillResetPassword(root, 'NextExample2')
  await clickButton(root, '确认修改')
  assert.match(textContent(root), /暂时无法确认新密码是否已保存/)
  assert.doesNotMatch(textContent(root), /密码修改成功/)
  await clickButton(root, '确认修改')
  assert.match(textContent(root), /请重新获取短信验证码/)
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '验证身份')
  assert.deepEqual(JSON.parse(storage.get('users')), session)
  assert.equal(router.currentRoute.value.path, '/forgot-password')
  assert.deepEqual(errors, [])

  await clickButton(root, '重新获取')
  await fillRegistrationCode(root, '000003')
  await clickButton(root, '下一步')
  assert.equal(find(root, node => node.tag === 'input' && node.placeholder === '请输入新密码').value, '')
  await fillResetPassword(root, 'NextExample2')
  await clickButton(root, '确认修改')
  assert.match(textContent(root), /密码修改成功/)
  assert.deepEqual(submitted, ['test-authorization-1', 'test-authorization-1', 'test-authorization-1', 'test-authorization-2'])
})

test('返回验证或重新进入找回密码页都不能使用上一次的授权', async context => {
  const { root, router, storage } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    if (config.url === '/users/resetPassword/sms') return recoverySmsReceipt
    assert.equal(config.url, '/users/resetPassword/verify')
    return recoveryAuthorization
  })

  await verifyRecovery(root)
  await fillResetPassword(root, 'Example1')
  await clickButton(root, '返回验证身份')
  assert.equal(find(root, node => node.tag === 'input' && node.placeholder === '请输入手机号').value, '13800000021')
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '')
  await clickButton(root, '下一步')
  assert.match(textContent(root), /请先获取短信验证码/)

  await clickButton(root, '重新获取')
  await fillRegistrationCode(root, '000003')
  await clickButton(root, '下一步')
  await router.push('/login')
  await router.push('/forgot-password')
  await nextTick()
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '验证身份')
  assert.equal(router.currentRoute.value.fullPath, '/forgot-password')
  assert.equal(storage.has('users'), false)
})

test('找回发码可在频控和服务故障后重试，改号后丢弃迟到的发码回执', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const stale = Promise.withResolvers()
  const sends = []
  const { root } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    assert.equal(config.url, '/users/resetPassword/sms')
    sends.push(JSON.parse(config.data).telNum)
    if (sends.length === 1) return stale.promise
    if (sends.length === 2) {
      throw registrationError(config, 429, '请等待后重试', { error_code: 'wait', retry_after: 1 })
    }
    if (sends.length === 3) throw registrationError(config, 503, '短信服务暂不可用')
    return { request_id: 'sms-current', masked_phone: '138****0022', sign: '当前签名', retry_after: 0 }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000021')
  await clickButton(root, '获取验证码')
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '000021')
  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000022')
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '')
  await clickButton(root, '获取验证码')
  assert.match(textContent(root), /请等待后重试/)
  await clickButton(root, '1 秒后重发')
  assert.equal(sends.length, 2)
  context.mock.timers.tick(1_000)
  await nextTick()
  await clickButton(root, '重新获取')
  assert.match(textContent(root), /短信服务暂不可用/)
  await clickButton(root, '重新获取')
  assert.match(textContent(root), /当前签名/)
  assert.doesNotMatch(textContent(root), /请等待后重试|短信服务暂不可用/)
  stale.resolve({ request_id: 'sms-stale', masked_phone: '138****0021', sign: '过期反馈', retry_after: 99 })
  await setImmediate()
  await nextTick()
  assert.doesNotMatch(textContent(root), /过期反馈|99 秒/)
  assert.deepEqual(sends, ['13800000021', '13800000022', '13800000022', '13800000022'])
})

test('重新进入找回并填写新号码后，迟到的旧核验结果不能进入修改密码', async context => {
  const previousPhone = '13800000021'
  const currentPhone = '13800000022'
  const previousVerification = Promise.withResolvers()
  const verifications = []
  const { root } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    const payload = JSON.parse(config.data)
    if (config.url === '/users/resetPassword/sms') {
      return payload.telNum === previousPhone ? recoverySmsReceipt : {
        request_id: 'current-request', masked_phone: '138****0022', sign: '当前签名', retry_after: 0,
      }
    }
    assert.equal(config.url, '/users/resetPassword/verify')
    verifications.push(payload)
    return payload.telNum === previousPhone ? previousVerification.promise : recoveryAuthorization
  })

  await verifyRecovery(root, previousPhone)
  assert.deepEqual(verifications, [{ telNum: previousPhone, request_id: 'sms-1', code: '000003' }])
  await clickButton(root, '返回登录')
  await fillInput(root, node => node.placeholder === '请输入手机号', currentPhone)
  await clickButton(root, '忘记密码？')
  await clickButton(root, '获取验证码')
  await fillRegistrationCode(root, '000004')

  previousVerification.resolve({ ...recoveryAuthorization, reset_token: 'obsolete-authorization' })
  await setImmediate()
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '验证身份')
  assert.match(textContent(root), /如果该手机号已绑定并验证，验证码已发送至 138\*\*\*\*0022，请留意【当前签名】/)
  assert.equal(find(root, node => node.tag === 'input' && node['aria-label'] === '短信验证码').value, '000004')

  await clickButton(root, '下一步')
  assert.deepEqual(verifications[1], { telNum: currentPhone, request_id: 'current-request', code: '000004' })
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '修改密码')
})

test('返回登录的导航尚未结束时，迟到的找回核验结果不会开放改密表单', async context => {
  const verification = Promise.withResolvers()
  const navigation = Promise.withResolvers()
  const { root, router } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    if (config.url === '/users/resetPassword/sms') return recoverySmsReceipt
    assert.equal(config.url, '/users/resetPassword/verify')
    return verification.promise
  })
  router.beforeResolve(to => {
    if (to.name === 'Login') return navigation.promise
  })

  await verifyRecovery(root)
  await clickButton(root, '返回登录')
  verification.resolve(recoveryAuthorization)
  await setImmediate()
  assert.equal(router.currentRoute.value.name, 'ForgotPassword')
  assert.equal(find(root, node => node['aria-current'] === 'step').text.trim(), '验证身份')

  navigation.resolve()
  await setImmediate()
  assert.equal(router.currentRoute.value.name, 'Login')
})

test('离开改密步骤的导航尚未结束时，迟到的保存结果不会更新找回页面', async context => {
  const saving = Promise.withResolvers()
  const navigation = Promise.withResolvers()
  let saves = 0
  const { root, router } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    if (config.url === '/users/resetPassword/sms') return recoverySmsReceipt
    if (config.url === '/users/resetPassword/verify') return recoveryAuthorization
    assert.equal(config.url, '/users/resetPassword')
    saves++
    return saving.promise
  })
  router.beforeResolve(to => {
    if (to.name === 'Login') return navigation.promise
  })

  await verifyRecovery(root)
  await fillResetPassword(root, 'Example1')
  await clickButton(root, '确认修改')
  const leaving = router.push('/login')
  await setImmediate()
  await clickButton(root, '确认修改')
  assert.equal(saves, 1)
  saving.resolve(null)
  await setImmediate()
  assert.equal(router.currentRoute.value.name, 'ForgotPassword')
  assert.doesNotMatch(textContent(root), /密码修改成功/)

  navigation.resolve()
  await leaving
  assert.equal(router.currentRoute.value.name, 'Login')
})

test('返回登录未完成时不能重新发送短信，导航被拦截时继续原倒计时', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const navigation = Promise.withResolvers()
  let sends = 0
  const { root, router } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    assert.equal(config.url, '/users/resetPassword/sms')
    sends++
    return { ...recoverySmsReceipt, retry_after: 1 }
  })
  router.beforeResolve(to => {
    if (to.name === 'Login') return navigation.promise
  })
  await fillInput(root, node => node.placeholder === '请输入手机号', '13800000021')
  await clickButton(root, '获取验证码')
  await clickButton(root, '返回登录')
  assert.match(textContent(root), /1 秒后重发/)
  context.mock.timers.tick(1000)
  await nextTick()
  await clickButton(root, '重新获取')
  assert.equal(sends, 1)

  navigation.resolve(false)
  await setImmediate()
  assert.equal(router.currentRoute.value.name, 'ForgotPassword')
  await clickButton(root, '重新获取')
  assert.equal(sends, 2)
})

test('重置成功后两份旧登录会话各自访问受保护资源时清理并返回登录', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000021', is_admin: false, phone_verified: true }
  const protectedReads = []
  let changed = false
  function adapter(config) {
    if (config.url === '/users/info') {
      protectedReads.push(config.headers.Authorization)
      if (changed) throw registrationError(config, 401, '登录已过期')
      return account
    }
    if (config.url === '/users/resetPassword/sms') return recoverySmsReceipt
    if (config.url === '/users/resetPassword/verify') return recoveryAuthorization
    assert.equal(config.url, '/users/resetPassword')
    changed = true
    return null
  }

  const first = await mountPage(context, Layout, '/', adapter, { token: 'old-one', userInfo: account })
  await setImmediate()
  const second = await mountPage(context, Layout, '/', adapter, { token: 'old-two', userInfo: account })
  await setImmediate()
  assert.deepEqual(protectedReads, ['Bearer old-one', 'Bearer old-two'])

  const recovery = await mountPage(context, ForgotPassword, '/forgot-password', adapter)
  await verifyRecovery(recovery.root)
  await fillResetPassword(recovery.root, 'Example1')
  await clickButton(recovery.root, '确认修改')
  assert.equal(first.store.token, 'old-one')
  assert.equal(second.store.token, 'old-two')

  for (const session of [first, second]) {
    setActivePinia(session.pinia)
    bindRouter(session.router)
    await assert.rejects(request.get('/users/info'))
    await setImmediate()
    assert.equal(session.router.currentRoute.value.path, '/login')
    assert.equal(session.store.token, null)
    assert.deepEqual(JSON.parse(session.storage.get('users')), { token: null, userInfo: null })
  }
  assert.deepEqual(protectedReads, ['Bearer old-one', 'Bearer old-two', 'Bearer old-one', 'Bearer old-two'])
  assert.deepEqual(errors, ['登录已过期，请重新登录', '登录已过期，请重新登录'])
})

test('重置后用新密码登录，旧会话迟到的 401 保留新的登录状态', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000021', is_admin: false, phone_verified: true }
  const previousSession = { token: 'old-session', userInfo: account }
  const currentSession = { token: 'new-session', userInfo: account }
  const oldRequestStarted = Promise.withResolvers()
  const replyToOldRequest = Promise.withResolvers()
  let resetCompleted = false
  const { root, router, store, storage } = await mountPage(context, ForgotPassword, '/forgot-password', config => {
    switch (config.url) {
    case '/users/info':
      oldRequestStarted.resolve(config.headers.Authorization)
      return replyToOldRequest.promise.then(() => { throw registrationError(config, 401, '登录已过期') })
    case '/users/resetPassword/sms': return recoverySmsReceipt
    case '/users/resetPassword/verify': return recoveryAuthorization
    case '/users/resetPassword':
      resetCompleted = true
      return null
    case '/users/login':
      assert.ok(resetCompleted)
      assert.deepEqual(JSON.parse(config.data), { telNum: account.telNum, password })
      return currentSession
    default: assert.fail(`意外的请求 ${config.url}`)
    }
  }, previousSession)

  const pendingProfileRead = assert.rejects(request.get('/users/info'), { code: 'ERR_CANCELED' })
  assert.equal(await oldRequestStarted.promise, 'Bearer old-session')
  await verifyRecovery(root, account.telNum)
  await fillResetPassword(root, password)
  await clickButton(root, '确认修改')
  await clickButton(root, '返回登录')
  await fillInput(root, node => node.placeholder === '请输入手机号', account.telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', password)
  await clickButton(root, '登录')
  assert.deepEqual({ token: store.token, userInfo: store.userInfo }, currentSession)

  replyToOldRequest.resolve()
  await pendingProfileRead
  await setImmediate()
  assert.equal(router.currentRoute.value.path, '/')
  assert.deepEqual(JSON.parse(storage.get('users')), currentSession)
  assert.deepEqual(errors, [])
})
