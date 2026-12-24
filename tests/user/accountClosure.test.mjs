import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AxiosError } from 'axios'
import { nextTick } from 'vue'
import {
  ElMessageBox, errors, find, infos, Layout, mountPage,
  registrationError, successes, textContent, warnings,
} from '../support/accountPage.mjs'

const account = {
  id: 7,
  username: 'First',
  telNum: '13800000007',
  is_admin: false,
  phone_verified: true,
}
const session = { token: 'first-token', userInfo: account }
const nextSession = { token: 'next-token', userInfo: { ...account, id: 8, username: 'Next' } }
const clearedSession = { token: null, userInfo: null }
const profilePath = 'GET /api/users/info'
const deletePath = 'DELETE /api/users/deleteUser'
const logoutPath = 'POST /api/users/logout'
const unconfirmedDeletion = '暂时无法确认账号是否已注销，正在检查登录状态。请先不要重复注销。'
const unconfirmedLogout = '暂时无法确认是否已退出。请刷新页面检查登录状态。'

function deletionTimeout(config) {
  return new AxiosError('timeout of 60000ms exceeded', AxiosError.ECONNABORTED, config)
}

function gatewayError(config, status) {
  return new AxiosError(
    `Request failed with status code ${status}`,
    AxiosError.ERR_BAD_RESPONSE,
    config,
    undefined,
    { status, data: '<h1>Gateway error</h1>', headers: {}, config },
  )
}

function findRetry(root) {
  return find(root, node => node.tag === 'button' && textContent(node).trim() === '重新核实')
}

async function mountAccount(context, respond, initialProfile = account) {
  const requests = []
  ElMessageBox.confirm = async () => 'confirm'
  const page = await mountPage(context, Layout, '/', config => {
    const request = `${config.method.toUpperCase()} ${config.baseURL}${config.url}`
    requests.push(request)
    if (requests.length === 1 && request === profilePath) return initialProfile
    return respond(config)
  }, session)
  await setImmediate()
  assert.deepEqual(requests, [profilePath])
  const menu = find(page.root, node => node.tag === 'el-dropdown')
  return { ...page, requests, choose: command => menu.onCommand(command) }
}

const accountClosureInternalError = '系统故障，暂时无法确认账号是否已注销。请联系开发人员核实，先不要重复注销'
for (const [failure, reject, warning = unconfirmedDeletion] of [
  ['超时', deletionTimeout],
  ['收到网关 504 响应', config => gatewayError(config, 504)],
  ['收到专项故障提示', config => registrationError(config, 500, accountClosureInternalError, {
    reason_code: 'ACCOUNT_CLOSURE_INTERNAL_ERROR',
  }), accountClosureInternalError],
]) {
  test(`注销${failure}后立即提示，并发起一次新的用户资料请求，资料有效仍保持登录`, async context => {
    const verification = Promise.withResolvers()
    const { choose, requests, root, router, storage } = await mountAccount(context, config => {
      if (config.method === 'delete') throw reject(config)
      assert.deepEqual(warnings, [warning])
      return verification.promise
    })

    const operation = choose('deleteUser')
    await setImmediate()
    assert.deepEqual(warnings, [warning])
    assert.deepEqual(errors, [])
    assert.deepEqual(requests, [profilePath, deletePath, profilePath])
    verification.resolve(account)
    await operation
    await nextTick()

    assert.match(textContent(root), /当前仍处于登录状态，无法确认账号是否已注销。请联系开发人员核实，先不要重复注销。/)
    assert.doesNotMatch(textContent(root), /重新核实/)
    assert.deepEqual(JSON.parse(storage.get('users')), session)
    assert.equal(router.currentRoute.value.path, '/')
    assert.deepEqual(requests, [profilePath, deletePath, profilePath])
    assert.deepEqual(warnings, [warning])
  })
}

test('自动核实遇网络错误可手动核实，连续点击只发送一次资料请求', async context => {
  const verification = Promise.withResolvers()
  let attempts = 0
  const { choose, requests, root, storage } = await mountAccount(context, config => {
    if (config.method === 'delete') throw deletionTimeout(config)
    if (++attempts === 1) throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config)
    return verification.promise
  })

  await choose('deleteUser')
  await nextTick()
  assert.match(textContent(root), /暂时无法核实登录状态/)
  assert.deepEqual(requests, [profilePath, deletePath, profilePath])
  const retry = findRetry(root)
  const manualCheck = retry.onClick()
  void retry.onClick()
  await setImmediate()
  assert.deepEqual(requests, [profilePath, deletePath, profilePath, profilePath])
  verification.resolve(account)
  await manualCheck
  await nextTick()

  assert.match(textContent(root), /当前仍处于登录状态，无法确认账号是否已注销。请联系开发人员核实，先不要重复注销。/)
  assert.doesNotMatch(textContent(root), /重新核实/)
  assert.deepEqual(JSON.parse(storage.get('users')), session)
  assert.deepEqual(warnings, [unconfirmedDeletion])
  assert.deepEqual(errors, [])
})

test('再注销时发生网络错误仍可手动核实先前未确认的注销结果', async context => {
  let deletionAttempts = 0
  let verificationAttempts = 0
  const { choose, requests, root, router, storage } = await mountAccount(context, config => {
    if (config.method === 'delete' && ++deletionAttempts === 1) throw deletionTimeout(config)
    if (config.method === 'get' && ++verificationAttempts === 3) return account
    throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config)
  })

  await choose('deleteUser')
  await choose('deleteUser')
  await nextTick()

  assert.deepEqual(requests, [profilePath, deletePath, profilePath, deletePath, profilePath])
  assert.deepEqual(warnings, [unconfirmedDeletion, unconfirmedDeletion])
  assert.deepEqual(errors, [])
  await findRetry(root).onClick()
  await nextTick()
  assert.deepEqual(requests, [profilePath, deletePath, profilePath, deletePath, profilePath, profilePath])
  assert.match(textContent(root), /当前仍处于登录状态，无法确认账号是否已注销。请联系开发人员核实，先不要重复注销。/)
  assert.deepEqual(JSON.parse(storage.get('users')), session)
  assert.equal(router.currentRoute.value.path, '/')
})

test('主动再次注销等待期间禁止重复操作，收到 409 后只显示公开原因', async context => {
  const response = Promise.withResolvers()
  const reason = '二值变化检测任务仍在处理或等待清理，请稍后再注销'
  let attempts = 0
  const { choose, requests, root, router, storage } = await mountAccount(context, async config => {
    if (config.method === 'get') {
      throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config)
    }
    if (++attempts === 1) throw deletionTimeout(config)
    await response.promise
    throw registrationError(config, 409, reason, null)
  })

  await choose('deleteUser')
  await nextTick()
  const retry = findRetry(root)
  const deletion = choose('deleteUser')
  void choose('deleteUser')
  void retry.onClick()
  await setImmediate()
  response.resolve()
  await deletion
  await nextTick()

  assert.deepEqual(requests, [profilePath, deletePath, profilePath, deletePath])
  assert.doesNotMatch(textContent(root), /重新核实|暂时无法确认账号是否已注销/)
  assert.deepEqual(errors, [reason])
  assert.deepEqual(warnings, [unconfirmedDeletion])
  assert.deepEqual(JSON.parse(storage.get('users')), session)
  assert.equal(router.currentRoute.value.path, '/')
})

for (const [command, path, label] of [
  ['logout', logoutPath, '退出登录'],
  ['deleteUser', deletePath, '注销'],
]) {
  test(`主动取消${label}只给出取消反馈，不请求接口`, async context => {
    const { choose, requests, router, storage } = await mountAccount(context, () => {
      assert.fail('取消后不发送请求')
    })
    ElMessageBox.confirm = async () => { throw command === 'logout' ? 'cancel' : 'close' }

    await choose(command)

    assert.deepEqual(requests, [profilePath])
    assert.deepEqual(infos, [`已取消${label}`])
    assert.deepEqual([...errors, ...warnings, ...successes], [])
    assert.deepEqual(JSON.parse(storage.get('users')), session)
    assert.equal(router.currentRoute.value.path, '/')
  })

  test(`确认${label}并收到成功回执时清理会话，返回登录页`, async context => {
    const receipt = command === 'logout' ? null : { id: 7, deleted_images: 2 }
    const { choose, requests, root, router, storage } = await mountAccount(context, config => {
      if (command === 'deleteUser') assert.equal(config.timeout, 60_000)
      return receipt
    })
    const menuItem = find(root, node => node.tag === 'el-dropdown-item' && node.command === command)
    assert.equal(textContent(menuItem).trim(), command === 'logout' ? '退出登录' : '注销账号')

    await choose(command)

    assert.deepEqual(requests, [profilePath, path])
    assert.deepEqual(successes, [command === 'logout' ? '已退出登录' : '注销成功'])
    assert.deepEqual([...errors, ...warnings, ...infos], [])
    assert.deepEqual(JSON.parse(storage.get('users')), clearedSession)
    assert.equal(router.currentRoute.value.path, '/login')
  })

  test(`${label}遇网络错误时提示操作未确认，并保留登录`, async context => {
    const { choose, requests, router, storage } = await mountAccount(context, config => {
      throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config)
    })

    await choose(command)

    assert.deepEqual(requests, command === 'logout' ? [profilePath, path] : [profilePath, path, profilePath])
    assert.deepEqual(errors, command === 'logout' ? [unconfirmedLogout] : [])
    assert.deepEqual(warnings, command === 'logout' ? [] : [unconfirmedDeletion])
    assert.deepEqual(infos, [])
    assert.deepEqual(successes, [])
    assert.deepEqual(JSON.parse(storage.get('users')), session)
    assert.equal(router.currentRoute.value.path, '/')
  })

  test(`${label}遇无公开原因的网关错误时提示操作未确认`, async context => {
    const { choose, requests, router, storage } = await mountAccount(context, config => {
      throw gatewayError(config, command === 'logout' ? 503 : 500)
    })

    await choose(command)

    assert.deepEqual(requests, command === 'logout' ? [profilePath, path] : [profilePath, path, profilePath])
    assert.deepEqual(errors, command === 'logout' ? [unconfirmedLogout] : [])
    assert.deepEqual(warnings, command === 'logout' ? [] : [unconfirmedDeletion])
    assert.deepEqual([...infos, ...successes], [])
    assert.deepEqual(JSON.parse(storage.get('users')), session)
    assert.equal(router.currentRoute.value.path, '/')
  })

  test(`${label}缺少有效回执时保留登录`, async context => {
    const { choose, requests, router, storage } = await mountAccount(context, () => undefined)

    await choose(command)

    assert.deepEqual(requests, command === 'logout' ? [profilePath, path] : [profilePath, path, profilePath])
    assert.deepEqual(errors, command === 'logout' ? [unconfirmedLogout] : [])
    assert.deepEqual(warnings, command === 'logout' ? [] : [unconfirmedDeletion])
    assert.deepEqual(successes, [])
    assert.deepEqual(JSON.parse(storage.get('users')), session)
    assert.equal(router.currentRoute.value.path, '/')
  })
}

test('超时后的核实收到 401，仅报告登录已过期并清理当前会话', async context => {
  const { choose, requests, root, router, storage } = await mountAccount(context, config => {
    if (config.method === 'delete') throw deletionTimeout(config)
    assert.deepEqual(warnings, [unconfirmedDeletion])
    throw registrationError(config, 401, '登录已过期', null)
  })

  await choose('deleteUser')
  await setImmediate()

  assert.deepEqual(requests, [profilePath, deletePath, profilePath])
  assert.deepEqual(errors, ['登录已过期，请重新登录'])
  assert.deepEqual(warnings, [unconfirmedDeletion])
  assert.deepEqual(successes, [])
  assert.doesNotMatch(textContent(root), /重新核实/)
  assert.deepEqual(JSON.parse(storage.get('users')), clearedSession)
  assert.equal(router.currentRoute.value.path, '/login')
})

test('有持久化资料和旧资料请求在途时，新请求仍绕过缓存独立核实', async context => {
  const oldProfile = Promise.withResolvers()
  const verification = Promise.withResolvers()
  const { choose, requests, root, storage } = await mountAccount(context, config => {
    if (config.method === 'delete') throw deletionTimeout(config)
    assert.equal(config.headers.Authorization, 'Bearer first-token')
    assert.equal(config.headers.get('Cache-Control'), 'no-cache')
    return verification.promise
  }, oldProfile.promise)
  assert.deepEqual(JSON.parse(storage.get('users')), session)

  const deletion = choose('deleteUser')
  await setImmediate()
  assert.deepEqual(requests, [profilePath, deletePath, profilePath])
  oldProfile.resolve(account)
  await setImmediate()
  assert.match(textContent(root), /正在核实当前登录状态/)

  verification.resolve(account)
  await deletion
  await nextTick()
  assert.match(textContent(root), /当前仍处于登录状态，无法确认账号是否已注销。请联系开发人员核实，先不要重复注销。/)
  assert.deepEqual(requests, [profilePath, deletePath, profilePath])
  assert.deepEqual(warnings, [unconfirmedDeletion])
})

test('换号后旧注销请求迟到超时，不发起核实或修改新会话', async context => {
  const response = Promise.withResolvers()
  const { choose, requests, router, store, storage } = await mountAccount(context, async config => {
    await response.promise
    throw deletionTimeout(config)
  })

  const deletion = choose('deleteUser')
  await setImmediate()
  assert.deepEqual(requests, [profilePath, deletePath])
  assert.equal(store.startSession(nextSession, store.sessionVersion), true)
  response.resolve()
  await deletion

  assert.deepEqual(requests, [profilePath, deletePath])
  assert.deepEqual([...errors, ...warnings, ...infos, ...successes], [])
  assert.deepEqual(JSON.parse(storage.get('users')), nextSession)
  assert.equal(router.currentRoute.value.path, '/')
})

test('换号后旧核实的迟到 401 不提示、不清理新会话或跳转', async context => {
  const verification = Promise.withResolvers()
  const page = await mountAccount(context, async config => {
    if (config.method === 'delete') throw deletionTimeout(config)
    await verification.promise
    throw registrationError(config, 401, '登录已过期', null)
  })
  const { choose, requests, root, router, store, storage } = page

  const deletion = choose('deleteUser')
  await setImmediate()
  assert.deepEqual(requests, [profilePath, deletePath, profilePath])
  assert.equal(store.startSession(nextSession, store.sessionVersion), true)
  verification.resolve()
  await deletion
  await nextTick()

  assert.deepEqual(requests, [profilePath, deletePath, profilePath])
  assert.deepEqual(warnings, [unconfirmedDeletion])
  assert.deepEqual([...errors, ...infos, ...successes], [])
  assert.doesNotMatch(textContent(root), /核实当前登录状态|重新核实|暂时无法确认账号是否已注销/)
  assert.deepEqual(JSON.parse(storage.get('users')), nextSession)
  assert.equal(router.currentRoute.value.path, '/')
})
