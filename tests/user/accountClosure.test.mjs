import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AxiosError } from 'axios'
import { nextTick } from 'vue'
import { RouterView } from 'vue-router'
import {
  accountClosureDialog, clickButton, descendants, ElMessageBox, errors, find, infos, Layout, mountPage,
  readyAccountClosurePreview, registrationError, successes, textContent, warnings,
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
const previewPath = 'GET /api/users/deleteUser'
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

async function mountAccount(context, respond, initialProfile = account, preview = readyAccountClosurePreview) {
  const requests = []
  ElMessageBox.confirm = async () => 'confirm'
  const page = await mountPage(context, Layout, '/', config => {
    const request = `${config.method.toUpperCase()} ${config.baseURL}${config.url}`
    requests.push(request)
    if (requests.length === 1 && request === profilePath) return initialProfile
    if (request === previewPath) return preview()
    return respond(config)
  }, session)
  await setImmediate()
  assert.deepEqual(requests, [profilePath])
  const menu = find(page.root, node => node.tag === 'el-dropdown')
  async function perform(command) {
    await menu.onCommand(command)
    if (command === 'deleteUser') await clickButton(accountClosureDialog(page.root), '确认注销')
  }
  return { ...page, requests, perform, choose: command => menu.onCommand(command) }
}

const deletionCounts = readyAccountClosurePreview().counts

test('注销先核对全部在途工作，刷新后仅更新核对结果', async context => {
  let previewCount = 0
  const { choose, requests, root } = await mountAccount(context, () => assert.fail('阻挡时无法提交注销'), account, () => {
    const blockers = [
      { kind: 'image_upload', count: 1, targets: [{ type: 'upload', id: '1234567890abcdef1234567890abcdef' }] },
      { kind: 'pdf_report', count: 2, targets: [{ type: 'task', id: '42' }, { type: 'task', id: '43' }] },
      { kind: 'download_transfer', count: 1, targets: [{ type: 'task', id: '44' }] },
    ]
    return { blockers: ++previewCount === 1 ? blockers : blockers.slice(1), counts: deletionCounts, confirmation_token: null }
  })

  await choose('deleteUser')
  await nextTick()
  const dialog = accountClosureDialog(root)
  const text = textContent(dialog)
  assert.match(text, /影像上传/)
  assert.match(text, /PDF 报告/)
  assert.match(text, /请等待当前下载完成/)
  assert.doesNotMatch(text, /确认注销/)
  assert.equal(find(dialog, node => node.tag === 'a' && textContent(node).trim() === '处理上传 90abcdef').href,
    '/database?uploadId=1234567890abcdef1234567890abcdef')
  assert.equal(find(dialog, node => node.tag === 'a' && textContent(node).trim() === '查看任务 43').href, '/tasks?task=43')
  assert.equal(find(dialog, node => node.tag === 'a' && textContent(node).trim() === '查看任务 44').href, '/tasks?task=44')
  find(dialog, node => node.tag === 'button' && textContent(node).trim() === '刷新状态').onClick(new MouseEvent('click'))
  await setImmediate()
  assert.doesNotMatch(textContent(dialog), /影像上传/)
  assert.match(textContent(dialog), /PDF 报告/)
  assert.deepEqual(requests, [profilePath, previewPath, previewPath])
})

test('无具体编号的阻挡按所属业务提供入口，系统清理和下载只提示处理方式', async context => {
  const kinds = ['image_upload', 'map_publication', 'identification_area_scan', 'binary_change', 'cleanup', 'download_transfer']
  const { root, choose } = await mountAccount(context, () => assert.fail('未确认不写请求'), account, () => ({
    blockers: kinds.map(kind => ({ kind, count: 1, targets: [] })),
    counts: deletionCounts,
    confirmation_token: null,
  }))

  await choose('deleteUser')
  const rows = [...descendants(accountClosureDialog(root))].filter(node => node.tag === 'li')
  assert.deepEqual(rows.map(row => [...descendants(row)]
    .filter(node => node.tag === 'a')
    .map(node => [textContent(node).trim(), node.href])), [
    [['打开影像管理', '/database']],
    [['打开影像管理', '/database']],
    [['查看识别历史', '/changeDetection/identification-history']],
    [['打开任务中心', '/tasks']],
    [],
    [],
  ])
  assert.match(textContent(rows[4]), /请等待系统处理/)
  assert.match(textContent(rows[5]), /请等待当前下载完成/)
})

test('注销范围变化时展示最新数量，等员工明确再次确认才提交新凭证', async context => {
  const tokens = []
  const { root, perform, requests, router, storage } = await mountAccount(context, config => {
    const body = JSON.parse(config.data)
    tokens.push(body.confirmation_token)
    if (tokens.length > 1) return { id: account.id, deleted_images: 3 }
    const updated = readyAccountClosurePreview('updated-preview')
    updated.counts.images = 3
    throw registrationError(config, 409, '注销范围有变化', {
      reason_code: 'ACCOUNT_CLOSURE_PREVIEW_CHANGED', ...updated,
    })
  })

  await perform('deleteUser')
  const dialog = accountClosureDialog(root)
  assert.match(textContent(dialog), /请查看最新内容并再次确认/)
  assert.match(textContent(dialog), /影像\s*3 项/)
  assert.deepEqual(JSON.parse(storage.get('users')), session)
  assert.deepEqual(requests, [profilePath, previewPath, deletePath])
  assert.deepEqual(tokens, ['account-preview'])

  await clickButton(dialog, '确认注销')
  assert.deepEqual(tokens, ['account-preview', 'updated-preview'])
  assert.equal(router.currentRoute.value.path, '/login')
})

test('从注销落到指定上传，没有本机草稿也可确认取消尚未接手的会话', async context => {
  const uploadId = '1234567890abcdef1234567890abcdef'
  const uploadPath = `/images/uploads/${uploadId}`
  const requests = []
  const { root } = await mountPage(context, RouterView, `/database?uploadId=${uploadId}`, config => {
    if (config.url === '/users/info') return account
    if (config.url === '/images') return { ...config.params, items: [], total: 0, totalPages: 0 }
    assert.equal(config.url, uploadPath)
    requests.push(config.method)
    return { uploadId, status: config.method === 'delete' ? 'cancelled' : 'paused' }
  }, session, [], { renderCatalog: true })
  await setImmediate()

  const dialog = find(root, node => node.tag === 'el-dialog' && node.title === '影像上传状态')
  assert.match(textContent(dialog), /已暂停/)
  await clickButton(dialog, '取消本次上传')
  assert.deepEqual(requests, ['get'])
  await clickButton(dialog, '确认取消上传')
  assert.match(textContent(dialog), /本次上传已取消/)
  assert.deepEqual(requests, ['get', 'delete'])
})

test('浏览器另一个标签页切换账号后，原标签页清除旧注销预览并保留新会话', async context => {
  const browser = new EventTarget()
  Object.defineProperty(globalThis, 'window', { configurable: true, value: browser })
  context.after(() => { delete globalThis.window })
  const requests = []
  const { root, router, storage, store } = await mountPage(context, RouterView, '/database', config => {
    requests.push([config.method, config.url])
    if (config.url === '/users/info') return account
    assert.equal(config.method, 'get')
    return { blockers: [], counts: deletionCounts, confirmation_token: 'first-preview' }
  }, session)
  await setImmediate()
  await find(root, node => node.tag === 'el-dropdown').onCommand('deleteUser')
  await nextTick()
  assert.match(textContent(root), /确认注销/)

  storage.set('users', JSON.stringify(nextSession))
  browser.dispatchEvent(Object.assign(new Event('storage'), { key: 'users', storageArea: globalThis.localStorage }))
  await setImmediate()

  assert.doesNotMatch(textContent(root), /确认注销|待删除资料/)
  assert.equal(router.currentRoute.value.path, '/login')
  assert.equal(store.token, null)
  assert.deepEqual(JSON.parse(storage.get('users')), nextSession)
  assert.deepEqual(requests, [['get', '/users/info'], ['get', '/users/deleteUser']])
})

test('另一个标签页的新会话已保存但事件未到时，旧窗口确认也不提交注销', async context => {
  const { root, choose, requests, router, storage } = await mountAccount(context, () => {
    assert.fail('切换账号后旧窗口不提交注销')
  })
  await choose('deleteUser')
  storage.set('users', JSON.stringify(nextSession))
  await clickButton(accountClosureDialog(root), '确认注销')

  assert.deepEqual(requests, [profilePath, previewPath])
  assert.deepEqual(JSON.parse(storage.get('users')), nextSession)
  assert.equal(router.currentRoute.value.path, '/login')
})

test('切换账号后，迟到的旧预检回包不覆盖新账号的待删除资料', async context => {
  const pending = Promise.withResolvers()
  let attempts = 0
  const { root, choose, requests, store } = await mountAccount(context, () => assert.fail('未确认不写请求'), account, () => {
    if (++attempts === 1) return pending.promise
    const preview = readyAccountClosurePreview('new-account')
    preview.counts.images = 8
    return preview
  })
  const previous = choose('deleteUser')
  await setImmediate()
  assert.match(textContent(root), /正在核对未完成工作/)
  store.startSession(nextSession, store.sessionVersion)
  await choose('deleteUser')
  pending.resolve(readyAccountClosurePreview('old-account'))
  await previous
  await nextTick()

  assert.match(textContent(accountClosureDialog(root)), /影像\s*8 项/)
  assert.deepEqual(requests, [profilePath, previewPath, previewPath])
})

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
    const { perform, requests, root, router, storage } = await mountAccount(context, config => {
      if (config.method === 'delete') throw reject(config)
      assert.deepEqual(warnings, [warning])
      return verification.promise
    })

    const operation = perform('deleteUser')
    await setImmediate()
    assert.deepEqual(warnings, [warning])
    assert.deepEqual(errors, [])
    assert.deepEqual(requests, [profilePath, previewPath, deletePath, profilePath])
    verification.resolve(account)
    await operation
    await nextTick()

    assert.match(textContent(root), /当前仍处于登录状态，无法确认账号是否已注销。请联系开发人员核实，先不要重复注销。/)
    assert.doesNotMatch(textContent(root), /重新核实/)
    assert.deepEqual(JSON.parse(storage.get('users')), session)
    assert.equal(router.currentRoute.value.path, '/')
    assert.deepEqual(requests, [profilePath, previewPath, deletePath, profilePath])
    assert.deepEqual(warnings, [warning])
  })
}

test('自动核实遇网络错误可手动核实，连续点击只发送一次资料请求', async context => {
  const verification = Promise.withResolvers()
  let attempts = 0
  const { perform, requests, root, storage } = await mountAccount(context, config => {
    if (config.method === 'delete') throw deletionTimeout(config)
    if (++attempts === 1) throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config)
    return verification.promise
  })

  await perform('deleteUser')
  await nextTick()
  assert.match(textContent(root), /暂时无法核实登录状态/)
  assert.deepEqual(requests, [profilePath, previewPath, deletePath, profilePath])
  const retry = findRetry(root)
  const manualCheck = retry.onClick()
  void retry.onClick()
  await setImmediate()
  assert.deepEqual(requests, [profilePath, previewPath, deletePath, profilePath, profilePath])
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
  const { perform, requests, root, router, storage } = await mountAccount(context, config => {
    if (config.method === 'delete' && ++deletionAttempts === 1) throw deletionTimeout(config)
    if (config.method === 'get' && ++verificationAttempts === 3) return account
    throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config)
  })

  await perform('deleteUser')
  await perform('deleteUser')
  await nextTick()

  assert.deepEqual(requests, [profilePath, previewPath, deletePath, profilePath, previewPath, deletePath, profilePath])
  assert.deepEqual(warnings, [unconfirmedDeletion, unconfirmedDeletion])
  assert.deepEqual(errors, [])
  await findRetry(root).onClick()
  await nextTick()
  assert.deepEqual(requests, [profilePath, previewPath, deletePath, profilePath, previewPath, deletePath, profilePath, profilePath])
  assert.match(textContent(root), /当前仍处于登录状态，无法确认账号是否已注销。请联系开发人员核实，先不要重复注销。/)
  assert.deepEqual(JSON.parse(storage.get('users')), session)
  assert.equal(router.currentRoute.value.path, '/')
})

test('主动再次注销等待期间禁止重复操作，收到旧式 409 后在窗口显示公开原因', async context => {
  const response = Promise.withResolvers()
  const reason = '二值变化检测任务仍在处理或等待清理，请稍后再注销'
  let attempts = 0
  const { choose, perform, requests, root, router, storage } = await mountAccount(context, async config => {
    if (config.method === 'get') {
      throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config)
    }
    if (++attempts === 1) throw deletionTimeout(config)
    await response.promise
    throw registrationError(config, 409, reason, null)
  })

  await perform('deleteUser')
  await nextTick()
  const retry = findRetry(root)
  const deletion = perform('deleteUser')
  void choose('deleteUser')
  void retry.onClick()
  await setImmediate()
  const pendingText = textContent(accountClosureDialog(root))
  assert.match(pendingText, /正在注销账号，请等待处理结果/)
  assert.doesNotMatch(pendingText, /取消|刷新状态/)
  response.resolve()
  await deletion
  await nextTick()

  assert.deepEqual(requests, [profilePath, previewPath, deletePath, profilePath, previewPath, deletePath])
  assert.doesNotMatch(textContent(root), /重新核实|暂时无法确认账号是否已注销/)
  assert.match(textContent(accountClosureDialog(root)), new RegExp(reason))
  assert.deepEqual(errors, [])
  assert.deepEqual(warnings, [unconfirmedDeletion])
  assert.deepEqual(JSON.parse(storage.get('users')), session)
  assert.equal(router.currentRoute.value.path, '/')
})

for (const [command, path, label] of [
  ['logout', logoutPath, '退出登录'],
  ['deleteUser', deletePath, '注销'],
]) {
  test(`主动取消${label}不发送写请求`, async context => {
    const { choose, requests, root, router, storage } = await mountAccount(context, () => {
      assert.fail('取消后不发送请求')
    })
    ElMessageBox.confirm = async () => { throw command === 'logout' ? 'cancel' : 'close' }

    await choose(command)
    if (command === 'deleteUser') await clickButton(accountClosureDialog(root), '取消')

    assert.deepEqual(requests, command === 'logout' ? [profilePath] : [profilePath, previewPath])
    assert.deepEqual(infos, command === 'logout' ? [`已取消${label}`] : [])
    assert.deepEqual([...errors, ...warnings, ...successes], [])
    assert.deepEqual(JSON.parse(storage.get('users')), session)
    assert.equal(router.currentRoute.value.path, '/')
  })

  test(`确认${label}并收到成功回执时清理会话，返回登录页`, async context => {
    const receipt = command === 'logout' ? null : { id: 7, deleted_images: 2 }
    const { perform, requests, root, router, storage } = await mountAccount(context, config => {
      if (command === 'deleteUser') assert.equal(config.timeout, 60_000)
      return receipt
    })
    const menuItem = find(root, node => node.tag === 'el-dropdown-item' && node.command === command)
    assert.equal(textContent(menuItem).trim(), command === 'logout' ? '退出登录' : '注销账号')

    await perform(command)

    assert.deepEqual(requests, command === 'logout' ? [profilePath, path] : [profilePath, previewPath, path])
    assert.deepEqual(successes, [command === 'logout' ? '已退出登录' : '注销成功'])
    assert.deepEqual([...errors, ...warnings, ...infos], [])
    assert.deepEqual(JSON.parse(storage.get('users')), clearedSession)
    assert.equal(router.currentRoute.value.path, '/login')
  })

  test(`${label}遇网络错误时提示操作未确认，并保留登录`, async context => {
    const { perform, requests, router, storage } = await mountAccount(context, config => {
      throw new AxiosError('Network Error', AxiosError.ERR_NETWORK, config)
    })

    await perform(command)

    assert.deepEqual(requests, command === 'logout' ? [profilePath, path] : [profilePath, previewPath, path, profilePath])
    assert.deepEqual(errors, command === 'logout' ? [unconfirmedLogout] : [])
    assert.deepEqual(warnings, command === 'logout' ? [] : [unconfirmedDeletion])
    assert.deepEqual(infos, [])
    assert.deepEqual(successes, [])
    assert.deepEqual(JSON.parse(storage.get('users')), session)
    assert.equal(router.currentRoute.value.path, '/')
  })

  test(`${label}遇无公开原因的网关错误时提示操作未确认`, async context => {
    const { perform, requests, router, storage } = await mountAccount(context, config => {
      throw gatewayError(config, command === 'logout' ? 503 : 500)
    })

    await perform(command)

    assert.deepEqual(requests, command === 'logout' ? [profilePath, path] : [profilePath, previewPath, path, profilePath])
    assert.deepEqual(errors, command === 'logout' ? [unconfirmedLogout] : [])
    assert.deepEqual(warnings, command === 'logout' ? [] : [unconfirmedDeletion])
    assert.deepEqual([...infos, ...successes], [])
    assert.deepEqual(JSON.parse(storage.get('users')), session)
    assert.equal(router.currentRoute.value.path, '/')
  })

  test(`${label}缺少有效回执时保留登录`, async context => {
    const { perform, requests, router, storage } = await mountAccount(context, () => undefined)

    await perform(command)

    assert.deepEqual(requests, command === 'logout' ? [profilePath, path] : [profilePath, previewPath, path, profilePath])
    assert.deepEqual(errors, command === 'logout' ? [unconfirmedLogout] : [])
    assert.deepEqual(warnings, command === 'logout' ? [] : [unconfirmedDeletion])
    assert.deepEqual(successes, [])
    assert.deepEqual(JSON.parse(storage.get('users')), session)
    assert.equal(router.currentRoute.value.path, '/')
  })
}

test('超时后的核实收到 401，仅报告登录已过期并清理当前会话', async context => {
  const { perform, requests, root, router, storage } = await mountAccount(context, config => {
    if (config.method === 'delete') throw deletionTimeout(config)
    assert.deepEqual(warnings, [unconfirmedDeletion])
    throw registrationError(config, 401, '登录已过期', null)
  })

  await perform('deleteUser')
  await setImmediate()

  assert.deepEqual(requests, [profilePath, previewPath, deletePath, profilePath])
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
  const { perform, requests, root, storage } = await mountAccount(context, config => {
    if (config.method === 'delete') throw deletionTimeout(config)
    assert.equal(config.headers.Authorization, 'Bearer first-token')
    assert.equal(config.headers.get('Cache-Control'), 'no-cache')
    return verification.promise
  }, oldProfile.promise)
  assert.deepEqual(JSON.parse(storage.get('users')), session)

  const deletion = perform('deleteUser')
  await setImmediate()
  assert.deepEqual(requests, [profilePath, previewPath, deletePath, profilePath])
  oldProfile.resolve(account)
  await setImmediate()
  assert.match(textContent(root), /正在核实当前登录状态/)

  verification.resolve(account)
  await deletion
  await setImmediate()
  assert.match(textContent(root), /当前仍处于登录状态，无法确认账号是否已注销。请联系开发人员核实，先不要重复注销。/)
  assert.deepEqual(requests, [profilePath, previewPath, deletePath, profilePath])
  assert.deepEqual(warnings, [unconfirmedDeletion])
})

test('换号后旧注销请求迟到超时，不发起核实或修改新会话', async context => {
  const response = Promise.withResolvers()
  const { perform, requests, router, store, storage } = await mountAccount(context, async config => {
    await response.promise
    throw deletionTimeout(config)
  })

  const deletion = perform('deleteUser')
  await setImmediate()
  assert.deepEqual(requests, [profilePath, previewPath, deletePath])
  assert.equal(store.startSession(nextSession, store.sessionVersion), true)
  response.resolve()
  await deletion

  assert.deepEqual(requests, [profilePath, previewPath, deletePath])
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
  const { perform, requests, root, router, store, storage } = page

  const deletion = perform('deleteUser')
  await setImmediate()
  assert.deepEqual(requests, [profilePath, previewPath, deletePath, profilePath])
  assert.equal(store.startSession(nextSession, store.sessionVersion), true)
  verification.resolve()
  await deletion
  await nextTick()

  assert.deepEqual(requests, [profilePath, previewPath, deletePath, profilePath])
  assert.deepEqual(warnings, [unconfirmedDeletion])
  assert.deepEqual([...errors, ...infos, ...successes], [])
  assert.doesNotMatch(textContent(root), /核实当前登录状态|重新核实|暂时无法确认账号是否已注销/)
  assert.deepEqual(JSON.parse(storage.get('users')), nextSession)
  assert.equal(router.currentRoute.value.path, '/')
})
