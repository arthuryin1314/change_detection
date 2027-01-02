import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { AxiosError } from 'axios'
import { nextTick } from 'vue'
import {
  textContent,
  find,
  descendants,
  fillInput,
  formField,
  clickButton,
  mountPage,
  legacyPassword,
  registrationError,
  newPasswordHint,
  Layout,
  errors,
  ElMessageBox,
  request,
  profileAvatar,
  openProfileDialog,
  assertAvatar,
  accountClosureDialog,
  readyAccountClosurePreview,
} from '../support/accountPage.mjs'

function passwordDialog(root) {
  return [...descendants(root)].find(node => node.tag === 'el-dialog' && node.title === '修改密码')
}

async function openPasswordDialog(root) {
  const menu = find(root, node => node.tag === 'el-dropdown')
  const item = find(menu, node => node.tag === 'el-dropdown-item' && textContent(node).trim() === '修改密码')
  await menu.onCommand(item.command)
  await nextTick()
  const dialog = passwordDialog(root)
  assert.ok(dialog)
  return dialog
}

async function openPhoneChange(root, profile) {
  await clickButton(profile, '更换手机号')
  return find(root, node => node.tag === 'el-dialog' && node.title === '更换登录手机号')
}

test('未验证旧号使用原密码和新号验证码换号，继续使用原账号且保留未保存的用户名', async context => {
  const account = { id: 8, username: 'Before', telNum: '13800000002', is_admin: true, phone_verified: false }
  const updated = { ...account, telNum: '13900000003', phone_verified: true }
  const requests = []
  const { root, router, storage, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    const payload = JSON.parse(config.data)
    requests.push([config.method, config.url, config.params, payload])
    assert.equal(config.headers.Authorization, 'Bearer session-token')
    if (config.url === '/users/changePhone/sms') {
      return { request_id: 'phone-proof', masked_phone: '139****0003', sign: '换号签名', retry_after: 60 }
    }
    return updated
  }, { token: 'session-token', userInfo: account })
  await setImmediate()
  const profile = await openProfileDialog(root)
  await fillInput(profile, formField(profile, '用户名'), 'Draft')
  const dialog = await openPhoneChange(root, profile)
  await fillInput(dialog, formField(dialog, '新手机号'), updated.telNum)
  await clickButton(dialog, '获取验证码')
  assert.match(textContent(dialog), /验证码已发送至 139\*\*\*\*0003，请留意【换号签名】发送的短信。/)
  await fillInput(dialog, formField(dialog, '当前密码'), legacyPassword)
  await fillInput(dialog, formField(dialog, '短信验证码'), '012345')
  await clickButton(dialog, '确认更换')

  assert.deepEqual(requests, [
    ['post', '/users/changePhone/sms', undefined, { telNum: updated.telNum }],
    ['put', '/users/changePhone', undefined, { telNum: updated.telNum, oldPassword: legacyPassword, request_id: 'phone-proof', code: '012345' }],
  ])
  assert.equal(router.currentRoute.value.fullPath, '/')
  assert.deepEqual(store.userInfo, updated)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: 'session-token', userInfo: updated })
  const visibleProfile = find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
  assert.equal(find(visibleProfile, formField(visibleProfile, '用户名')).value, 'Draft')
  assert.equal(find(visibleProfile, formField(visibleProfile, '手机号')).value, updated.telNum)
  assert.match(textContent(visibleProfile), /已验证/)
  assert.doesNotMatch(textContent(root), /当前密码|换号签名/)
})

test('已验证账号换号失败时保留原绑定，错误密码和验证码可更正，已消费的结果必须重发', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: true }
  const telNum = '13900000003'
  const updated = { ...account, telNum }
  const attempts = []
  let sent = 0
  const { root, router, storage, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    if (config.url === '/users/changePhone/sms') {
      assert.deepEqual(JSON.parse(config.data), { telNum })
      return { request_id: `proof-${++sent}`, masked_phone: '139****0003', sign: '换号签名', retry_after: 0 }
    }
    assert.equal(config.url, '/users/changePhone')
    const payload = JSON.parse(config.data)
    attempts.push(payload)
    if (payload.oldPassword !== legacyPassword) {
      throw registrationError(config, 400, '当前密码错误', { field: 'oldPassword' })
    }
    if (payload.code !== '012345') {
      throw registrationError(config, 400, '验证码错误，请重新输入', { error_code: 'incorrect_code' })
    }
    if (payload.request_id === 'proof-1') {
      throw registrationError(config, 500, '系统故障，暂时无法确认换号结果。请刷新页面，在“修改用户资料”核对手机号，并联系开发人员', {
        error_code: 'reapply', reason_code: 'PHONE_CHANGE_INTERNAL_ERROR',
      })
    }
    return updated
  }, { token: 'session-token', userInfo: account })
  await setImmediate()
  const dialog = await openPhoneChange(root, await openProfileDialog(root))
  const passwordField = formField(dialog, '当前密码')
  const codeField = formField(dialog, '短信验证码')

  await fillInput(dialog, formField(dialog, '新手机号'), telNum)
  await fillInput(dialog, passwordField, 'wrong1')
  await fillInput(dialog, codeField, '999999')
  await clickButton(dialog, '确认更换')
  assert.equal(attempts.length, 0)
  assert.match(textContent(dialog), /请先获取短信验证码/)

  await clickButton(dialog, '获取验证码')
  await fillInput(dialog, codeField, '999999')
  await clickButton(dialog, '确认更换')
  const invalid = find(dialog, node => typeof node.class === 'string' && node.class.includes('is-error'))
  assert.ok(find(invalid, passwordField))
  assert.equal(find(dialog, codeField).value, '999999')
  assert.deepEqual(store.userInfo, account)

  await fillInput(dialog, passwordField, legacyPassword)
  await clickButton(dialog, '确认更换')
  assert.match(textContent(dialog), /验证码错误，请重新输入/)
  assert.doesNotMatch(textContent(dialog), /当前密码错误/)
  assert.equal(find(dialog, codeField).value, '999999')

  await fillInput(dialog, codeField, '012345')
  await clickButton(dialog, '确认更换')
  assert.match(textContent(dialog), /系统故障，暂时无法确认换号结果。请刷新页面，在“修改用户资料”核对手机号，并联系开发人员/)
  assert.equal(textContent(dialog).match(/暂时无法确认/g).length, 1)
  assert.doesNotMatch(textContent(dialog), /换号签名/)
  assert.equal(find(dialog, codeField).value, '')
  await clickButton(dialog, '确认更换')
  assert.equal(attempts.length, 3)
  assert.equal(router.currentRoute.value.fullPath, '/')
  assert.deepEqual(JSON.parse(storage.get('users')), { token: 'session-token', userInfo: account })
  assert.deepEqual(errors, [])

  await clickButton(dialog, '重新获取')
  await fillInput(dialog, codeField, '012345')
  await clickButton(dialog, '确认更换')
  assert.equal(attempts.length, 4)
  assert.deepEqual(attempts[3], { telNum, oldPassword: legacyPassword, request_id: 'proof-2', code: '012345' })
  assert.deepEqual(store.userInfo, updated)
})

test('换号只为有效且未占用的新号码发码，按服务端等待时间恢复重试', async context => {
  context.mock.timers.enable({ apis: ['Date', 'setInterval'] })
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: true }
  const sent = []
  const { root } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    assert.equal(config.url, '/users/changePhone/sms')
    const { telNum } = JSON.parse(config.data)
    sent.push(telNum)
    if (sent.length === 1) throw registrationError(config, 409, '该手机号已被占用，请更换手机号')
    if (sent.length === 2) {
      throw registrationError(config, 429, '请等待倒计时结束后重试', { error_code: 'wait', retry_after: 2 })
    }
    return { request_id: 'current-proof', masked_phone: '139****0004', sign: '换号签名', retry_after: 3 }
  }, { token: 'session-token', userInfo: account })
  await setImmediate()
  const dialog = await openPhoneChange(root, await openProfileDialog(root))
  const phoneField = formField(dialog, '新手机号')
  await fillInput(dialog, phoneField, '123')
  await clickButton(dialog, '获取验证码')
  assert.equal(sent.length, 0)
  const invalid = find(dialog, node => typeof node.class === 'string' && node.class.includes('is-error'))
  assert.ok(find(invalid, phoneField))

  await fillInput(dialog, phoneField, '13900000003')
  await clickButton(dialog, '获取验证码')
  assert.match(textContent(dialog), /该手机号已被占用，请更换手机号/)
  await fillInput(dialog, phoneField, '13900000004')
  assert.doesNotMatch(textContent(dialog), /已被占用/)
  await clickButton(dialog, '获取验证码')
  assert.match(textContent(dialog), /请等待倒计时结束后重试/)
  await clickButton(dialog, '2 秒后重发')
  assert.deepEqual(sent, ['13900000003', '13900000004'])
  context.mock.timers.tick(2000)
  await nextTick()
  assert.doesNotMatch(textContent(dialog), /请等待倒计时结束后重试/)
  await clickButton(dialog, '重新获取')
  assert.match(textContent(dialog), /验证码已发送至 139\*\*\*\*0004，请留意【换号签名】/)
  assert.match(textContent(dialog), /3 秒后重发/)
  assert.deepEqual(sent, ['13900000003', '13900000004', '13900000004'])
})

test('换号改填号码或取消时清空验证码，迟到的发码响应不会写入当前表单', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: true }
  const beforeEdit = Promise.withResolvers()
  const beforeCancel = Promise.withResolvers()
  const sent = []
  const { root, storage } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    assert.equal(config.url, '/users/changePhone/sms')
    sent.push(JSON.parse(config.data).telNum)
    if (sent.length === 1) return beforeEdit.promise
    return beforeCancel.promise
  }, { token: 'session-token', userInfo: account })
  await setImmediate()
  const profile = await openProfileDialog(root)
  await fillInput(profile, formField(profile, '用户名'), 'Draft')
  const dialog = await openPhoneChange(root, profile)
  const phoneField = formField(dialog, '新手机号')
  const codeField = formField(dialog, '短信验证码')
  await fillInput(dialog, phoneField, '13900000003')
  await clickButton(dialog, '获取验证码')
  await clickButton(dialog, '获取验证码')
  assert.deepEqual(sent, ['13900000003'])

  await fillInput(dialog, codeField, '012345')
  await fillInput(dialog, phoneField, '13900000004')
  assert.equal(find(dialog, codeField).value, '')
  await clickButton(dialog, '获取验证码')
  assert.deepEqual(sent, ['13900000003', '13900000004'])
  beforeEdit.resolve({ request_id: 'stale', masked_phone: '139****0003', sign: '旧签名', retry_after: 5 })
  await setImmediate()
  assert.doesNotMatch(textContent(dialog), /旧签名|5 秒后重发/)

  await fillInput(dialog, formField(dialog, '当前密码'), legacyPassword)
  await clickButton(dialog, '取消')
  assert.equal(find(profile, formField(profile, '用户名')).value, 'Draft')
  assert.doesNotMatch(textContent(root), /当前密码/)
  const reopened = await openPhoneChange(root, profile)
  beforeCancel.resolve({ request_id: 'canceled', masked_phone: '139****0004', sign: '已取消签名', retry_after: 8 })
  await setImmediate()
  for (const label of ['新手机号', '当前密码', '短信验证码']) {
    assert.equal(find(reopened, formField(reopened, label)).value, '')
  }
  assert.doesNotMatch(textContent(reopened), /已取消签名|8 秒后重发/)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: 'session-token', userInfo: account })
})

test('换号提交中不可重复提交或取消，收到 401 后按既有流程清除会话并回登录页', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: true }
  const pending = Promise.withResolvers()
  const submissions = []
  const { root, router, storage, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    if (config.url === '/users/changePhone/sms') {
      return { request_id: 'phone-proof', masked_phone: '139****0003', sign: '换号签名', retry_after: 0 }
    }
    assert.equal(config.url, '/users/changePhone')
    submissions.push(config)
    return pending.promise
  }, { token: 'expired-token', userInfo: account })
  await setImmediate()
  const dialog = await openPhoneChange(root, await openProfileDialog(root))
  await fillInput(dialog, formField(dialog, '新手机号'), '13900000003')
  await clickButton(dialog, '获取验证码')
  await fillInput(dialog, formField(dialog, '当前密码'), legacyPassword)
  await fillInput(dialog, formField(dialog, '短信验证码'), '012345')
  await clickButton(dialog, '确认更换')
  await clickButton(dialog, '确认更换')
  await clickButton(dialog, '取消')
  assert.equal(submissions.length, 1)
  assert.equal(find(dialog, formField(dialog, '当前密码')).disabled, true)
  assert.equal(find(dialog, node => node.tag === 'button' && textContent(node).trim() === '重新获取').disabled, true)
  assert.equal(find(root, node => node.tag === 'el-dialog' && node.title === '更换登录手机号'), dialog)

  pending.reject(registrationError(submissions[0], 401, '登录过期'))
  await setImmediate()
  assert.deepEqual(errors, ['登录已过期，请重新登录'])
  assert.equal(router.currentRoute.value.fullPath, '/login')
  assert.equal(store.userInfo, null)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: null, userInfo: null })
  assert.doesNotMatch(textContent(root), /当前密码|换号签名/)
})

test('关闭个人资料后重新打开，迟到的换绑回执不能重新打开换绑弹窗', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: true }
  const pending = Promise.withResolvers()
  const { root } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    assert.equal(config.url, '/users/changePhone/sms')
    return pending.promise
  }, { token: 'session-token', userInfo: account })
  await setImmediate()
  const profile = await openProfileDialog(root)
  const dialog = await openPhoneChange(root, profile)
  await fillInput(dialog, formField(dialog, '新手机号'), '13900000003')
  await clickButton(dialog, '获取验证码')
  find(profile, node => node['aria-label'] === '关闭此对话框').onClick()
  await nextTick()
  await openProfileDialog(root)
  pending.resolve({ request_id: 'previous', masked_phone: '139****0003', sign: '旧签名', retry_after: 10 })
  await setImmediate()
  assert.doesNotMatch(textContent(root), /新手机号|旧签名|秒后重发/)
})

async function fillPasswordChange(dialog, { oldPassword, password, confirmPassword = password }) {
  await fillInput(dialog, formField(dialog, '原密码'), oldPassword)
  await fillInput(dialog, formField(dialog, '新密码'), password)
  await fillInput(dialog, formField(dialog, '确认新密码'), confirmPassword)
}

const firstAccount = { id: 8, username: 'First', telNum: '13800000002', is_admin: false, phone_verified: true }
const nextAccount = { id: 9, username: 'Next', telNum: '13900000003', is_admin: true, phone_verified: true }

for (const [command, endpoint] of [
  ['password', '/users/updatePassword'],
  ['logout', '/users/logout'],
  ['deleteUser', '/users/deleteUser'],
]) {
  test(`T04-04 旧会话的 ${endpoint} 迟到成功不会清除新会话`, async context => {
    const pending = Promise.withResolvers()
    const requests = []
    ElMessageBox.confirm = async () => {}
    const { root, router, store, storage } = await mountPage(context, Layout, '/', config => {
      if (config.url === '/users/info') return firstAccount
      if (config.method === 'get' && config.url === '/users/deleteUser') return readyAccountClosurePreview()
      requests.push([config.url, config.headers.Authorization])
      return pending.promise
    }, { token: 'first-token', userInfo: firstAccount })

    if (command === 'password') {
      const dialog = await openPasswordDialog(root)
      await fillPasswordChange(dialog, { oldPassword: legacyPassword, password: 'New!12' })
      await clickButton(dialog, '确认')
    } else {
      const operation = find(root, node => node.tag === 'el-dropdown').onCommand(command)
      if (command === 'deleteUser') {
        await operation
        await clickButton(accountClosureDialog(root), '确认注销')
      } else await setImmediate()
    }
    assert.deepEqual(requests, [[endpoint, 'Bearer first-token']])
    const nextSession = { token: 'next-token', userInfo: nextAccount }
    store.startSession(nextSession, store.sessionVersion)
    pending.resolve(command === 'deleteUser' ? { id: firstAccount.id, deleted_images: 0 } : null)
    await setImmediate()

    assert.equal(router.currentRoute.value.path, '/')
    assert.equal(store.token, 'next-token')
    assert.deepEqual(store.userInfo, nextAccount)
    assert.deepEqual(JSON.parse(storage.get('users')), nextSession)
  })
}

test('T04-04 退出确认弹窗不能在换号后对新会话发送请求', async context => {
  const confirmation = Promise.withResolvers()
  ElMessageBox.confirm = () => confirmation.promise
  const requests = []
  const { root, router, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return firstAccount
    requests.push(config.url)
    return null
  }, { token: 'first-token', userInfo: firstAccount })

  find(root, node => node.tag === 'el-dropdown').onCommand('logout')
  store.startSession({ token: 'next-token', userInfo: nextAccount }, store.sessionVersion)
  confirmation.resolve()
  await setImmediate()
  assert.deepEqual(requests, [])
  assert.equal(store.token, 'next-token')
  assert.equal(router.currentRoute.value.path, '/')
})

test('T04-04 注销被拒绝时保留当前会话，再次成功注销时清理会话', async context => {
  ElMessageBox.confirm = async () => {}
  const session = { token: 'first-token', userInfo: firstAccount }
  let attempts = 0
  const { root, router, store, storage } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return firstAccount
    assert.equal(config.url, '/users/deleteUser')
    if (config.method === 'get') return readyAccountClosurePreview()
    if (++attempts === 1) throw registrationError(config, 403, '注销被拒绝')
    return { id: firstAccount.id, deleted_images: 0 }
  }, session)
  const dropdown = find(root, node => node.tag === 'el-dropdown')
  await dropdown.onCommand('deleteUser')
  const dialog = accountClosureDialog(root)
  await clickButton(dialog, '确认注销')
  assert.match(textContent(dialog), /注销被拒绝/)
  assert.equal(router.currentRoute.value.path, '/')
  assert.deepEqual(JSON.parse(storage.get('users')), session)

  await clickButton(dialog, '刷新状态')
  await clickButton(dialog, '确认注销')
  assert.equal(router.currentRoute.value.path, '/login')
  assert.equal(store.token, null)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: null, userInfo: null })
})

test('个人菜单改密原样提交历史原密码与新密码，成功后清除持久会话并返回登录', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: false }
  const session = { token: 'session-token', userInfo: account }
  const updates = []
  const { root, router, storage, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    assert.equal(config.headers.Authorization, 'Bearer session-token')
    updates.push([config.method, config.url, config.params, JSON.parse(config.data)])
    return null
  }, session)

  const dialog = await openPasswordDialog(root)
  const oldPassword = legacyPassword
  const password = 'New!12' + 'x'.repeat(14)
  await fillPasswordChange(dialog, { oldPassword, password })
  await clickButton(dialog, '确认')

  assert.deepEqual(updates, [['put', '/users/updatePassword', undefined, { oldPassword, password }]])
  assert.equal(passwordDialog(root), undefined)
  assert.equal(router.currentRoute.value.fullPath, '/login')
  assert.equal(store.token, null)
  assert.equal(store.userInfo, null)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: null, userInfo: null })
})

test('菜单改密要求原密码、检查新密码长度和确认值，关闭后清空表单', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: false }
  const requests = []
  const { root } = await mountPage(context, Layout, '/', config => {
    if (config.url !== '/users/info') requests.push(config.url)
    return account
  }, { token: 'session-token', userInfo: account })

  const dialog = await openPasswordDialog(root)
  const newInput = find(dialog, formField(dialog, '新密码'))
  const hint = find(dialog, node => newInput['aria-describedby'].split(' ').includes(node.id))
  assert.equal(textContent(hint), newPasswordHint)

  for (const [values, invalidField] of [
    [{ oldPassword: '', password: 'New!12' }, '原密码'],
    [{ oldPassword: legacyPassword, password: 'Ab1!x' }, '新密码'],
    [{ oldPassword: legacyPassword, password: 'Ab1' + '!'.repeat(18) }, '新密码'],
    [{ oldPassword: legacyPassword, password: 'New!12', confirmPassword: 'New!13' }, '确认新密码'],
    [{ oldPassword: 'Same!1', password: 'Same!1' }, '新密码'],
  ]) {
    await fillPasswordChange(dialog, values)
    await clickButton(dialog, '确认')
    assert.deepEqual(requests, [])
    const invalid = find(dialog, node => typeof node.class === 'string' && node.class.includes('is-error'))
    assert.ok(find(invalid, formField(dialog, invalidField)))
    assert.equal(textContent(hint), newPasswordHint)
  }

  find(dialog, node => node['aria-label'] === '关闭此对话框').onClick()
  await nextTick()
  assert.equal(passwordDialog(root), undefined)
  const reopened = await openPasswordDialog(root)
  for (const label of ['原密码', '新密码', '确认新密码']) {
    assert.equal(find(reopened, formField(reopened, label)).value, '')
  }
})

test('个人菜单改密被服务端拒绝后保留登录和表单，可修正后再次提交', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: false }
  const session = { token: 'session-token', userInfo: account }
  const currentPassword = 'Valid!1'
  const newPassword = 'New!12'
  const pending = Promise.withResolvers()
  let attempts = 0
  const { root, router, storage, store } = await mountPage(context, Layout, '/', async config => {
    if (config.url === '/users/info') return account
    assert.equal(config.url, '/users/updatePassword')
    assert.equal(config.headers.Authorization, 'Bearer session-token')
    attempts++
    if (attempts === 1) await pending.promise
    const { oldPassword } = JSON.parse(config.data)
    if (oldPassword !== currentPassword) {
      throw new AxiosError('请求失败', undefined, config, undefined, {
        status: 400, data: { code: 400, message: '原密码不正确', data: { field: 'oldPassword' } }, headers: {}, config,
      })
    }
    return null
  }, session)

  const dialog = await openPasswordDialog(root)
  await fillPasswordChange(dialog, { oldPassword: 'Wrong!1', password: newPassword })
  await clickButton(dialog, '确认')
  const confirm = find(dialog, node => node.tag === 'button' && textContent(node).trim() === '确认')
  assert.equal(confirm.disabled, true)
  await clickButton(dialog, '确认')
  assert.equal(attempts, 1)
  pending.resolve()
  await setImmediate()
  assert.equal(confirm.disabled, false)
  const invalid = find(dialog, node => typeof node.class === 'string' && node.class.includes('is-error'))
  assert.ok(find(invalid, formField(dialog, '原密码')))
  assert.equal(passwordDialog(root), dialog)
  assert.equal(find(dialog, formField(dialog, '原密码')).value, 'Wrong!1')
  assert.equal(find(dialog, formField(dialog, '新密码')).value, newPassword)
  assert.equal(router.currentRoute.value.path, '/')
  assert.deepEqual({ token: store.token, userInfo: store.userInfo }, session)
  assert.deepEqual(JSON.parse(storage.get('users')), session)

  await fillPasswordChange(dialog, { oldPassword: currentPassword, password: newPassword })
  await clickButton(dialog, '确认')
  assert.equal(attempts, 2)
  assert.deepEqual(errors, [])
  assert.equal(router.currentRoute.value.path, '/login')
})

test('资料刷新采用服务端的身份和手机号，普通用户看到只读手机号及未验证状态', async context => {
  const cachedUser = { id: 8, username: 'Admin', telNum: '13800000002', is_admin: true, phone_verified: true }
  const info = Promise.withResolvers()
  const { root, store } = await mountPage(context, Layout, '/', config => {
    assert.equal(config.url, '/users/info')
    assert.equal(config.headers.Authorization, 'Bearer session-token')
    return info.promise
  }, { token: 'session-token', userInfo: cachedUser })

  const avatar = profileAvatar(root)
  assertAvatar(avatar, 'A', true)

  const user = { ...cachedUser, telNum: '13800000003', is_admin: false, phone_verified: false }
  info.resolve(user)
  await setImmediate()
  assert.deepEqual(store.userInfo, user)
  assertAvatar(avatar, 'A', false)

  await avatar.onClick()
  await nextTick()
  const dialog = find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
  assert.match(textContent(dialog), /身份[\s]*普通用户/)
  assert.equal([...descendants(dialog)].filter(node => node.tag === 'input').length, 2)
  const phoneInput = find(dialog, formField(dialog, '手机号'))
  assert.equal(phoneInput.value, user.telNum)
  assert.equal(phoneInput.readonly, true)
  const verification = find(dialog, node => node.id === phoneInput['aria-describedby'])
  assert.equal(textContent(verification).trim(), '未验证')
})

test('旧会话补全管理员身份和已验证状态，改名后采用服务器返回的当前绑定', async context => {
  const cachedUser = { id: 8, username: 'Admin', telNum: '13800000002' }
  const updatedProfile = { username: 'Updated' }
  const profileUpdates = []
  const account = { ...cachedUser, is_admin: true, phone_verified: true }
  const updatedAccount = { ...account, ...updatedProfile, telNum: '13800000003', phone_verified: false }
  const { root, storage, store } = await mountPage(context, Layout, '/', config => {
    assert.equal(config.headers.Authorization, 'Bearer legacy-token')
    if (config.url === '/users/updateInfo') {
      profileUpdates.push(JSON.parse(config.data))
      return updatedAccount
    }
    assert.equal(config.url, '/users/info')
    return account
  }, { token: 'legacy-token', userInfo: cachedUser })

  const avatar = profileAvatar(root)
  assertAvatar(avatar, 'A', false)
  await setImmediate()
  assertAvatar(avatar, 'A', true)
  assert.deepEqual(store.userInfo, account)

  await avatar.onClick()
  await nextTick()
  const dialog = find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
  assert.match(textContent(dialog), /身份\s*管理员/)
  const fields = [...descendants(dialog)].filter(node => node.tag === 'input')
  assert.deepEqual(fields.map(input => input.value), [cachedUser.username, cachedUser.telNum])
  assert.match(textContent(dialog), /已验证/)
  await fillInput(dialog, node => node === fields[0], updatedProfile.username)
  await clickButton(dialog, '确认')

  assert.deepEqual(profileUpdates, [updatedProfile])
  assert.deepEqual(store.userInfo, updatedAccount)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: 'legacy-token', userInfo: updatedAccount })
  assertAvatar(avatar, 'U', true)

  await avatar.onClick()
  await nextTick()
  const reopened = find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
  assert.deepEqual([...descendants(reopened)].filter(node => node.tag === 'input').map(input => input.value), [
    updatedAccount.username,
    updatedAccount.telNum,
  ])
  assert.match(textContent(reopened), /未验证/)
})

test('修改个人资料会标出过长用户名，修正后提交去除首尾空格的名字', async context => {
  const account = { id: 8, username: '原名', telNum: '13800000002', is_admin: false, phone_verified: false }
  const updates = []
  const { root, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    updates.push(JSON.parse(config.data))
    return { ...account, ...updates.at(-1) }
  }, { token: 'session-token', userInfo: account })
  await setImmediate()

  const dialog = await openProfileDialog(root)
  const username = formField(dialog, '用户名')
  await fillInput(dialog, username, '图'.repeat(51))
  await clickButton(dialog, '确认')
  assert.deepEqual(updates, [])
  const invalid = find(dialog, node => typeof node.class === 'string' && node.class.includes('is-error'))
  assert.ok(find(invalid, username))

  await fillInput(dialog, username, ' 图 ')
  assert.match(textContent(dialog), /1～50 个字符/)
  await clickButton(dialog, '确认')
  assert.deepEqual(updates, [{ username: '图' }])
  assert.equal(store.userInfo.username, '图')
})

test('资料提交防重，保存失败可重试，改密和资料各自清理自己的草稿', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: false }
  const pending = Promise.withResolvers()
  const updates = []
  const { root, store } = await mountPage(context, Layout, '/', async config => {
    if (config.url === '/users/info') return account
    assert.equal(config.url, '/users/updateInfo')
    updates.push(JSON.parse(config.data))
    if (updates.length === 1) {
      await pending.promise
      throw new AxiosError('请求失败', undefined, config, undefined, {
        status: 409, data: { code: 409, message: '此名称已有人使用', data: { field: 'username', error_code: 'DATA_CONFLICT' } }, headers: {}, config,
      })
    }
    return { ...account, ...updates.at(-1) }
  }, { token: 'session-token', userInfo: account })
  await setImmediate()

  const abandoned = await openProfileDialog(root)
  await fillInput(abandoned, formField(abandoned, '用户名'), 'Abandoned')
  find(abandoned, node => node['aria-label'] === '关闭此对话框').onClick()
  await nextTick()

  const password = await openPasswordDialog(root)
  await fillPasswordChange(password, { oldPassword: legacyPassword, password: 'New!12' })
  await clickButton(password, '取消')
  const dialog = await openProfileDialog(root)
  const nameInput = find(dialog, formField(dialog, '用户名'))
  assert.equal(nameInput.value, account.username)
  await fillInput(dialog, formField(dialog, '用户名'), 'Taken')

  await clickButton(dialog, '确认')
  const cancel = find(dialog, node => node.tag === 'button' && textContent(node).trim() === '取消')
  const submit = find(dialog, node => node.tag === 'button' && textContent(node).trim() === '确认')
  assert.equal(cancel.disabled, true)
  assert.equal(submit.disabled, true)
  await clickButton(dialog, '确认')
  assert.deepEqual(updates, [{ username: 'Taken' }])
  pending.resolve()
  await setImmediate()

  assert.match(textContent(dialog), /用户名已存在.*换一个用户名/)
  assert.deepEqual(errors, [])
  assert.equal(nameInput.value, 'Taken')
  assert.equal(cancel.disabled, false)
  assert.equal(submit.disabled, false)
  assert.deepEqual(store.userInfo, account)
  await fillInput(dialog, formField(dialog, '用户名'), 'Updated')
  await clickButton(dialog, '确认')
  assert.deepEqual(updates, [{ username: 'Taken' }, { username: 'Updated' }])
  assert.equal(store.userInfo.username, 'Updated')

  const reopened = await openPasswordDialog(root)
  for (const label of ['原密码', '新密码', '确认新密码']) {
    assert.equal(find(reopened, formField(reopened, label)).value, '')
  }
})

test('刷新资料完成前无法改名，首次读取失败后可在弹窗重试', async context => {
  const cached = { id: 8, username: 'Cached', telNum: '13800000002', is_admin: false, phone_verified: true }
  const current = { ...cached, username: 'Current', telNum: '13800000003', phone_verified: false }
  const pending = Promise.withResolvers()
  const requests = []
  const { root } = await mountPage(context, Layout, '/', async config => {
    requests.push(config.url)
    if (requests.length === 1) {
      await pending.promise
      throw new AxiosError('请求失败', undefined, config, undefined, {
        status: 503, data: '<html><title>Service Unavailable</title></html>', headers: {}, config,
      })
    }
    return current
  }, { token: 'session-token', userInfo: cached })
  const dialog = await openProfileDialog(root)
  const username = find(dialog, formField(dialog, '用户名'))
  assert.equal(username.disabled, true)
  assert.doesNotMatch(textContent(dialog), /已验证/)
  await clickButton(dialog, '确认')
  assert.deepEqual(requests, ['/users/info'])
  pending.resolve()
  await setImmediate()

  assert.equal(errors.at(-1), '暂时查不到结果，请稍后重新查询')
  assert.equal(username.disabled, true)
  await clickButton(dialog, '重试')
  assert.deepEqual(requests, ['/users/info', '/users/info'])
  assert.equal(username.disabled, false)
  assert.equal(username.value, 'Current')
  assert.equal(find(dialog, formField(dialog, '手机号')).value, current.telNum)
  assert.match(textContent(dialog), /未验证/)
})

test('保存个人资料时登录过期会清除持久会话，并返回登录页', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: false }
  const { root, router, storage, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    assert.equal(config.url, '/users/updateInfo')
    assert.equal(config.headers.Authorization, 'Bearer expired-token')
    throw new AxiosError('请求失败', undefined, config, undefined, {
      status: 401, data: { detail: '登录过期' }, headers: {}, config,
    })
  }, { token: 'expired-token', userInfo: account })
  await setImmediate()
  const dialog = await openProfileDialog(root)
  await fillInput(dialog, formField(dialog, '用户名'), 'Updated')
  await clickButton(dialog, '确认')

  assert.deepEqual(errors, ['登录已过期，请重新登录'])
  assert.equal(router.currentRoute.value.path, '/login')
  assert.equal(store.token, null)
  assert.equal(store.userInfo, null)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: null, userInfo: null })
})

test('其他请求使登录过期后，迟到的改名响应不会恢复已清除的资料', async context => {
  const account = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: true }
  const pending = Promise.withResolvers()
  const { root, router, storage, store } = await mountPage(context, Layout, '/', config => {
    if (config.url === '/users/info') return account
    if (config.url === '/users/updateInfo') return pending.promise
    assert.equal(config.url, '/images/catalog')
    throw new AxiosError('请求失败', undefined, config, undefined, {
      status: 401, data: { detail: '登录过期' }, headers: {}, config,
    })
  }, { token: 'expired-token', userInfo: account })
  await setImmediate()
  const dialog = await openProfileDialog(root)
  await fillInput(dialog, formField(dialog, '用户名'), 'Updated')
  await clickButton(dialog, '确认')

  await assert.rejects(request.get('/images/catalog'))
  pending.resolve({ ...account, username: 'Updated' })
  await setImmediate()

  assert.deepEqual(errors, ['登录已过期，请重新登录'])
  assert.equal(router.currentRoute.value.path, '/login')
  assert.equal(store.token, null)
  assert.equal(store.userInfo, null)
  assert.deepEqual(JSON.parse(storage.get('users')), { token: null, userInfo: null })
})
