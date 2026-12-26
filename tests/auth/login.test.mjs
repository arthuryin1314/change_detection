import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import {
  assertAvatar,
  fillInput,
  clickButton,
  find,
  textContent,
  errors,
  mountPage,
  profileAvatar,
  legacyPassword,
  registrationError,
  Login,
} from '../support/accountPage.mjs'

test('登录会在密码字段提示长度，修正后可原样提交旧密码', async context => {
  const telNum = '13800000002'
  const requests = []
  const { root } = await mountPage(context, Login, '/login', config => {
    requests.push(JSON.parse(config.data))
    return { token: 'login-token', userInfo: { id: 8, username: '员工', telNum, is_admin: false, phone_verified: false } }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', '12345')
  await clickButton(root, '登录')
  assert.deepEqual(requests, [])
  const invalid = find(root, node => typeof node.class === 'string' && node.class.includes('is-error'))
  assert.ok(find(invalid, node => node.tag === 'input' && node.placeholder === '请输入密码'))
  assert.match(textContent(root), /6～20 位/)

  await fillInput(root, node => node.placeholder === '请输入密码', '  !猫! ')
  await clickButton(root, '登录')
  assert.deepEqual(requests, [{ telNum, password: '  !猫! ' }])
})

test('提交登录时提前加载首页代码，会话成功之前只保留登录页', async context => {
  const telNum = '13800000002'
  const userInfo = { id: 8, username: '普通用户', telNum, is_admin: false, phone_verified: true }
  const credentials = Promise.withResolvers()
  const events = []
  const { root, router, store, storage } = await mountPage(context, RouterView, '/login', config => {
    events.push(config.url)
    return credentials.promise
  })

  router.addRoute({
    path: '/', name: 'Layout', redirect: '/database',
    component: async () => {
      events.push('加载布局')
      return { render: () => h(RouterView) }
    },
    children: [{ path: '/database', name: 'Database', component: async () => {
      events.push('加载目录')
      return { render: () => h('p', '本人影像目录') }
    } }],
  })

  assert.deepEqual(events, [])
  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', legacyPassword)
  await clickButton(root, '登录')

  assert.deepEqual(events, ['/users/login', '加载布局', '加载目录'])
  assert.equal(router.currentRoute.value.path, '/login')
  assert.equal(store.token, null)
  assert.equal(storage.get('users'), undefined)
  assert.doesNotMatch(textContent(root), /本人影像目录/)

  credentials.resolve({ token: 'login-token', userInfo })
  await setImmediate()
  assert.equal(router.currentRoute.value.path, '/database')
  assert.match(textContent(root), /本人影像目录/)
  assert.deepEqual(events, ['/users/login', '加载布局', '加载目录'])
})

test('密码错误在首页资源仍在加载时即提示，资源加载随后失败也可重试登录', async context => {
  const telNum = '13800000002'
  const userInfo = { id: 8, username: '普通用户', telNum, is_admin: false, phone_verified: true }
  const home = Promise.withResolvers()
  const { root, router, store } = await mountPage(context, RouterView, '/login', config => {
    if (JSON.parse(config.data).password !== legacyPassword) {
      throw registrationError(config, 400, '手机号或密码错误')
    }
    return { token: 'login-token', userInfo }
  })
  let loads = 0
  router.addRoute('Layout', {
    path: '/database', name: 'Database', component: () => {
      loads++
      return loads === 1 ? home.promise : Promise.resolve({ render: () => h('p', '本人影像目录') })
    },
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', 'wrong-password')
  await clickButton(root, '登录')
  assert.equal(loads, 1)
  assert.deepEqual(errors, ['手机号或密码错误'])
  assert.equal(store.token, null)
  assert.equal(router.currentRoute.value.path, '/login')

  await fillInput(root, node => node.placeholder === '请输入密码', legacyPassword)
  await clickButton(root, '登录')
  assert.equal(loads, 1)
  assert.equal(router.currentRoute.value.path, '/login')

  home.reject(new Error('首页资源暂时不可用'))
  await setImmediate()
  assert.equal(loads, 2)
  assert.equal(router.currentRoute.value.path, '/database')
  assert.match(textContent(root), /本人影像目录/)
  assert.deepEqual(errors, ['手机号或密码错误'])
})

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

test('登录后首页使用本次返回的资料，进入管理员页面仍确认权限', async context => {
  const telNum = '13800000002'
  const userInfo = { id: 8, username: 'Admin', telNum, is_admin: true, phone_verified: false }
  const requests = []
  const { root, router } = await mountPage(context, RouterView, '/login', config => {
    requests.push(config.url)
    if (config.url === '/users/login') return { token: 'login-token', userInfo }
    assert.equal(config.url, '/users/info')
    assert.equal(config.headers.Authorization, 'Bearer login-token')
    return { ...userInfo, is_admin: false }
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', legacyPassword)
  await clickButton(root, '登录')

  assert.equal(router.currentRoute.value.path, '/database')
  assert.deepEqual(requests, ['/users/login'])
  assertAvatar(profileAvatar(root), 'A', true)

  await router.push('/userManagement')
  assert.deepEqual(requests, ['/users/login', '/users/info'])
  assert.equal(router.currentRoute.value.path, '/database')
  assertAvatar(profileAvatar(root), 'A', false)
})

test('登录失败定位到接口指定的密码字段，修改时不清空手机号', async context => {
  const telNum = '13800000002'
  const { root } = await mountPage(context, Login, '/login', config => {
    throw registrationError(config, 400, '密码错误', { field: 'password' })
  })
  const matchesPhone = node => node.tag === 'input' && node.placeholder === '请输入手机号'
  await fillInput(root, matchesPhone, telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', 'Wrong!1')
  await clickButton(root, '登录')

  const invalid = find(root, node => typeof node.class === 'string' && node.class.includes('is-error'))
  assert.ok(find(invalid, node => node.tag === 'input' && node.placeholder === '请输入密码'))
  assert.deepEqual(errors, [])
  await fillInput(root, node => node.placeholder === '请输入密码', legacyPassword)
  assert.equal(find(root, matchesPhone).value, telNum)
})

test('登录请求进行中不会重复提交，失败后可以修正并重试', async context => {
  const telNum = '13800000002'
  const userInfo = { id: 8, username: '普通用户', telNum, is_admin: false, phone_verified: true }
  const pending = Promise.withResolvers()
  const submissions = []
  const { root, router } = await mountPage(context, Login, '/login', config => {
    submissions.push(JSON.parse(config.data))
    if (submissions.length === 1) {
      return pending.promise.then(() => { throw registrationError(config, 400, '手机号或密码错误') })
    }
    return { token: 'current-token', userInfo }
  })
  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', 'wrong-password')
  await clickButton(root, '登录')
  const passwordField = find(root, node => node.tag === 'input' && node.placeholder === '请输入密码')
  const phoneField = find(root, node => node.tag === 'input' && node.placeholder === '请输入手机号')
  assert.equal(passwordField.disabled, true)
  assert.equal(phoneField.disabled, false)
  await clickButton(root, '登录')
  assert.deepEqual(submissions, [{ telNum, password: 'wrong-password' }])

  pending.resolve()
  await setImmediate()
  assert.deepEqual(errors, ['手机号或密码错误'])
  assert.equal(passwordField.disabled, false)
  await fillInput(root, node => node.placeholder === '请输入密码', legacyPassword)
  await clickButton(root, '登录')
  assert.deepEqual(submissions[1], { telNum, password: legacyPassword })
  assert.equal(router.currentRoute.value.path, '/')
})

test('登录成功后首页仍在加载时，不能再次发起登录请求', async context => {
  const telNum = '13800000002'
  const userInfo = { id: 8, username: '普通用户', telNum, is_admin: false, phone_verified: true }
  const navigation = Promise.withResolvers()
  let requests = 0
  const { root, router } = await mountPage(context, Login, '/login', () => {
    requests++
    return { token: 'current-token', userInfo }
  })
  router.beforeResolve(to => {
    if (to.path === '/') return navigation.promise
  })

  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', legacyPassword)
  await clickButton(root, '登录')
  assert.equal(router.currentRoute.value.name, 'Login')
  await clickButton(root, '登录')
  assert.equal(requests, 1)
  navigation.resolve()
  await setImmediate()
  assert.equal(router.currentRoute.value.path, '/')
})

test('登录过程中改填手机号，旧手机号的成功响应不会覆盖新账号', async context => {
  const previous = Promise.withResolvers()
  const firstPhone = '13800000001'
  const nextPhone = '13800000002'
  const currentUser = { id: 8, username: '当前账号', telNum: nextPhone, is_admin: false, phone_verified: true }
  const phones = []
  const { root, router, store } = await mountPage(context, Login, '/login', config => {
    const { telNum } = JSON.parse(config.data)
    phones.push(telNum)
    if (telNum === firstPhone) return previous.promise
    return { token: 'current-token', userInfo: currentUser }
  })
  await fillInput(root, node => node.placeholder === '请输入手机号', firstPhone)
  await fillInput(root, node => node.placeholder === '请输入密码', legacyPassword)
  await clickButton(root, '登录')
  await fillInput(root, node => node.placeholder === '请输入手机号', nextPhone)
  await clickButton(root, '登录')
  previous.resolve({ token: 'stale-token', userInfo: { ...currentUser, id: 7, telNum: firstPhone } })
  await setImmediate()
  assert.deepEqual(phones, [firstPhone, nextPhone])
  assert.equal(store.token, 'current-token')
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
  assert.deepEqual(errors, ['未能获取完整的账号信息，请重新登录。如果仍然无法登录，请联系开发人员。'])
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

test('外部离开登录页的导航进行中不能提交，被拦截后可继续登录', async context => {
  const telNum = '13800000002'
  const navigation = Promise.withResolvers()
  const userInfo = { id: 8, username: '管理员', telNum, is_admin: true, phone_verified: true }
  let requests = 0
  const { root, router, store } = await mountPage(context, Login, '/login', () => {
    requests++
    return { token: 'current-token', userInfo }
  })
  router.beforeResolve(to => {
    if (to.name === 'ForgotPassword') return navigation.promise
  })
  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', legacyPassword)
  const leaving = router.push('/forgot-password')
  await setImmediate()
  await clickButton(root, '登录')
  assert.equal(requests, 0)

  navigation.resolve(false)
  await leaving
  await clickButton(root, '登录')
  assert.equal(requests, 1)
  assert.equal(store.token, 'current-token')
  assert.equal(router.currentRoute.value.path, '/')
})
