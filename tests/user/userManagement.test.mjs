import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { nextTick } from 'vue'
import { RouterView } from 'vue-router'
import {
  textContent,
  descendants,
  find,
  fillInput,
  formField,
  clickButton,
  mountPage,
  successes,
  Layout,
  profileAvatar,
  openProfileDialog,
  assertAvatar,
} from '../support/accountPage.mjs'

test('缓存管理员身份的普通用户直达用户管理页时返回影像数据管理', async context => {
  const cachedUser = { id: 8, username: 'Admin', telNum: '13800000002', is_admin: true }
  const { root, router } = await mountPage(context, RouterView, '/userManagement', config => {
    assert.equal(config.url, '/users/info')
    assert.equal(config.headers.Authorization, 'Bearer session-token')
    return { ...cachedUser, is_admin: false, phone_verified: false }
  }, { token: 'session-token', userInfo: cachedUser })

  await setImmediate()
  assert.equal(router.currentRoute.value.path, '/database')
  assert.doesNotMatch(textContent(root), /用户管理/)
})

test('资料接口返回非布尔身份时拒绝进入用户管理', async context => {
  const cachedUser = { id: 8, username: 'Member', telNum: '13800000002', is_admin: false, phone_verified: false }
  const { router, store } = await mountPage(context, RouterView, '/userManagement', config => {
    if (config.url === '/users/manage') return []
    assert.equal(config.url, '/users/info')
    return { ...cachedUser, is_admin: 'false' }
  }, { token: 'session-token', userInfo: cachedUser })

  await setImmediate()
  assert.equal(router.currentRoute.value.path, '/database')
  assert.deepEqual(store.userInfo, cachedUser)
})

test('T04-02 直达用户管理时 Layout 沿用守卫查到的身份', async context => {
  const admin = { id: 1, username: 'Admin', telNum: '13800000001', is_admin: true, phone_verified: true }
  let reads = 0
  const { root, router } = await mountPage(context, RouterView, '/userManagement', config => {
    if (config.url === '/users/manage') return []
    assert.equal(config.url, '/users/info')
    return ++reads === 1 ? admin : { ...admin, is_admin: false }
  }, { token: 'admin-token', userInfo: admin })

  await setImmediate()
  assert.equal(router.currentRoute.value.path, '/userManagement')
  assert.match(textContent(root), /用户管理/)
  assertAvatar(profileAvatar(root), 'A', true)
  assert.equal(reads, 1)
})

test('被升级账号刷新后使用原有令牌显示管理员入口、皇冠和身份', async context => {
  const cachedUser = { id: 9, username: 'Member', telNum: '13800000003', is_admin: false }
  const info = Promise.withResolvers()
  const { root } = await mountPage(context, Layout, '/', config => {
    assert.equal(config.url, '/users/info')
    assert.equal(config.headers.Authorization, 'Bearer original-token')
    return info.promise
  }, { token: 'original-token', userInfo: cachedUser })

  assert.doesNotMatch(textContent(root), /用户管理/)
  assertAvatar(profileAvatar(root), 'M', false)

  info.resolve({ ...cachedUser, is_admin: true, phone_verified: false })
  await setImmediate()
  assert.match(textContent(root), /用户管理/)
  const avatar = profileAvatar(root)
  assertAvatar(avatar, 'M', true)
  await avatar.onClick()
  await nextTick()
  const dialog = find(root, node => node.tag === 'el-dialog' && node.title === '修改用户资料')
  assert.match(textContent(dialog), /身份\s*管理员/)
})

const managingAdmin = { id: 21, username: '当前管理员', telNum: '13800000021', is_admin: true, phone_verified: true }
const ownAccount = { id: 21, username: '当前管理员', is_admin: true }
const ordinaryAccount = { id: 22, username: '待升级账号', is_admin: false }
const adminSession = { token: 'admin-token', userInfo: managingAdmin }

test('T04-03 等待管理页导航时保存的最新资料决定权限，迟到资料不会覆盖保存结果', async context => {
  const previousProfile = { ...managingAdmin, username: 'Before', phone_verified: true }
  const currentProfile = { ...previousProfile, username: 'After', telNum: '13800000023', is_admin: false, phone_verified: false }
  const guardStarted = Promise.withResolvers()
  const guardResponse = Promise.withResolvers()
  let profileReads = 0
  const { root, router, storage } = await mountPage(context, RouterView, '/database', config => {
    if (config.url === '/users/manage') return [ownAccount, ordinaryAccount]
    if (config.url === '/users/updateInfo') {
      assert.deepEqual(JSON.parse(config.data), { username: 'After' })
      return currentProfile
    }
    assert.equal(config.url, '/users/info')
    profileReads++
    if (profileReads === 1) return previousProfile
    guardStarted.resolve()
    return guardResponse.promise
  }, { token: 'admin-token', userInfo: previousProfile })
  await setImmediate()
  assert.match(textContent(root), /用户管理/)

  const navigation = router.push('/userManagement')
  await guardStarted.promise
  const dialog = await openProfileDialog(root)
  await fillInput(dialog, formField(dialog, '用户名'), 'After')
  await clickButton(dialog, '确认')
  assertAvatar(profileAvatar(root), 'A', false)

  guardResponse.resolve(previousProfile)
  await navigation
  assert.equal(profileReads, 2)
  assert.equal(router.currentRoute.value.path, '/database')
  assert.deepEqual(JSON.parse(storage.get('users')).userInfo, currentProfile)
  const reopened = await openProfileDialog(root)
  assert.equal(find(reopened, formField(reopened, '用户名')).value, 'After')
  assert.equal(find(reopened, formField(reopened, '手机号')).value, currentProfile.telNum)
  assert.match(textContent(reopened), /未验证/)
})

for (const isAdmin of [false, true]) {
  test(`T04-02 Layout 与管理员守卫并发时采用同一份服务端身份（${isAdmin ? '管理员' : '普通用户'}）`, async context => {
    const cached = { ...managingAdmin, username: 'Before', phone_verified: true }
    const current = { ...cached, username: 'After', is_admin: isAdmin, phone_verified: false }
    const stale = { ...cached, is_admin: !isAdmin }
    const layoutStarted = Promise.withResolvers()
    const layoutResponse = Promise.withResolvers()
    let profileReads = 0
    const { root, router, storage } = await mountPage(context, RouterView, '/database', config => {
      if (config.url === '/users/manage') return [ownAccount, ordinaryAccount]
      assert.equal(config.url, '/users/info')
      if (++profileReads === 1) {
        layoutStarted.resolve()
        return layoutResponse.promise
      }
      return stale
    }, { token: 'admin-token', userInfo: cached })

    await layoutStarted.promise
    const navigation = router.push('/userManagement')
    // 若守卫另外发起请求，它会先于 Layout 收到一份不同的身份。
    await setImmediate()
    const dialog = await openProfileDialog(root)
    assert.equal(find(dialog, formField(dialog, '用户名')).disabled, true)
    layoutResponse.resolve(current)
    await navigation
    await setImmediate()

    assert.equal(router.currentRoute.value.path, isAdmin ? '/userManagement' : '/database')
    assert.equal(/用户管理/.test(textContent(root)), isAdmin)
    assertAvatar(profileAvatar(root), 'A', isAdmin)
    assert.deepEqual(JSON.parse(storage.get('users')).userInfo, current)
    assert.equal(profileReads, 1)
    const username = find(dialog, formField(dialog, '用户名'))
    assert.equal(username.disabled, false)
    assert.equal(username.value, 'After')
    assert.equal(find(dialog, formField(dialog, '手机号')).value, current.telNum)
    assert.match(textContent(dialog), /未验证/)
  })
}

test('进入用户管理期间更换会话时，迟到的旧资料不会覆盖新身份', async context => {
  const nextUser = { ...ordinaryAccount, telNum: '13800000022', phone_verified: false }
  const guardRequestStarted = Promise.withResolvers()
  const previousProfile = Promise.withResolvers()
  let checkingAccess = false
  const { router, store } = await mountPage(context, RouterView, '/database', config => {
    if (config.url === '/users/manage') return [ownAccount, ordinaryAccount]
    assert.equal(config.url, '/users/info')
    if (config.headers.Authorization === 'Bearer next-token') return nextUser
    assert.equal(config.headers.Authorization, 'Bearer admin-token')
    if (checkingAccess) {
      guardRequestStarted.resolve()
      return previousProfile.promise
    }
    return managingAdmin
  }, adminSession)

  await setImmediate()
  checkingAccess = true
  const navigation = router.push('/userManagement')
  await guardRequestStarted.promise
  store.startSession({ token: 'next-token', userInfo: nextUser }, store.sessionVersion)
  previousProfile.resolve(managingAdmin)
  await navigation

  assert.deepEqual(store.userInfo, nextUser)
  assert.equal(router.currentRoute.value.path, '/database')
})

test('管理员页面已打开时换成普通账号，会重新校验身份并离开管理页', async context => {
  const member = { ...ordinaryAccount, telNum: '13800000022', phone_verified: false }
  const listRequests = []
  const { root, router, store } = await mountPage(context, RouterView, '/userManagement', config => {
    if (config.url === '/users/manage') {
      listRequests.push(config.headers.Authorization)
      return [ownAccount, ordinaryAccount]
    }
    assert.equal(config.url, '/users/info')
    return config.headers.Authorization === 'Bearer admin-token' ? managingAdmin : member
  }, adminSession)
  await setImmediate()
  assert.equal(router.currentRoute.value.path, '/userManagement')

  store.startSession({ token: 'next-token', userInfo: member }, store.sessionVersion)
  await setImmediate()

  assert.equal(router.currentRoute.value.path, '/database')
  assert.doesNotMatch(textContent(root), /用户管理/)
  assert.deepEqual(listRequests, ['Bearer admin-token'])
})

test('管理员切换账号后，旧授权响应不会提示成功或改动当前列表', async context => {
  const nextAdmin = { ...managingAdmin, id: 23, username: '新的管理员', telNum: '13800000023' }
  const nextMember = { id: 24, username: '新的普通用户', is_admin: false }
  const previousPromotion = Promise.withResolvers()
  const promotions = []
  const { root, store } = await mountPage(context, RouterView, '/userManagement', config => {
    const nextSession = config.headers.Authorization === 'Bearer next-token'
    if (config.url === '/users/info') return nextSession ? nextAdmin : managingAdmin
    if (config.url === '/users/manage') return nextSession ? [nextMember] : [ordinaryAccount]
    assert.equal(config.url, '/users/22/promote')
    promotions.push(config.headers.Authorization)
    return previousPromotion.promise
  }, adminSession)

  await setImmediate()
  await clickButton(root, '升级为管理员')
  await clickButton(root, '确认升级')
  await clickButton(root, '确认升级')
  assert.deepEqual(promotions, ['Bearer admin-token'])
  store.startSession({ token: 'next-token', userInfo: nextAdmin }, store.sessionVersion)
  await setImmediate()
  assert.deepEqual(visibleAccounts(root), [['新的普通用户', '普通用户']])
  assert.doesNotMatch(textContent(root), /待升级账号/)

  previousPromotion.resolve(null)
  await setImmediate()
  assert.deepEqual(visibleAccounts(root), [['新的普通用户', '普通用户']])
  assert.deepEqual(successes, [])
})

async function selectRole(root, label) {
  const option = find(root, node => node.tag === 'label' && textContent(node).trim() === label)
  find(option, node => node.type === 'radio').listeners.change()
  await setImmediate()
}

function visibleAccounts(root) {
  const body = find(root, node => node.tag === 'tbody')
  return [...descendants(body)]
    .filter(node => node.tag === 'tr')
    .map(row => row.children.filter(node => node.tag === 'td').slice(0, 2).map(cell => textContent(cell).trim()))
}

test('管理员筛选全部、普通用户及管理员，全部和管理员列表均含本人', async context => {
  const requests = []
  const { root, router } = await mountPage(context, RouterView, '/userManagement', config => {
    if (config.url === '/users/info') return managingAdmin
    assert.equal(config.url, '/users/manage')
    assert.equal(config.method, 'get')
    assert.equal(config.headers.Authorization, 'Bearer admin-token')
    requests.push(config.params.role)
    return {
      all: [ownAccount, ordinaryAccount],
      user: [ordinaryAccount],
      admin: [ownAccount],
    }[config.params.role]
  }, adminSession)

  await setImmediate()
  assert.equal(router.currentRoute.value.path, '/userManagement')
  assert.deepEqual(visibleAccounts(root), [['当前管理员', '管理员'], ['待升级账号', '普通用户']])
  await selectRole(root, '普通用户')
  assert.deepEqual(visibleAccounts(root), [['待升级账号', '普通用户']])
  await selectRole(root, '管理员')
  assert.deepEqual(visibleAccounts(root), [['当前管理员', '管理员']])
  await selectRole(root, '全部')
  assert.deepEqual(visibleAccounts(root), [['当前管理员', '管理员'], ['待升级账号', '普通用户']])
  assert.deepEqual(requests, ['all', 'user', 'admin', 'all'])
})

test('取消或关闭升级确认不提交，确认后刷新列表并保留唯一账号', async context => {
  const promotions = []
  const accounts = [ownAccount, { ...ordinaryAccount }]
  const { root } = await mountPage(context, RouterView, '/userManagement', config => {
    if (config.url === '/users/info') return managingAdmin
    if (config.url === '/users/manage') {
      const role = config.params.role
      return accounts.filter(account => role === 'all' || account.is_admin === (role === 'admin'))
    }
    promotions.push([config.method, config.url, config.data])
    accounts[1].is_admin = true
    return null
  }, adminSession)

  await setImmediate()
  await selectRole(root, '普通用户')

  const findDialog = () => [...descendants(root)].find(node => node.tag === 'el-dialog')
  await clickButton(root, '升级为管理员')
  assert.match(textContent(findDialog()), /确定允许“待升级账号”管理模型，并给其他用户开通同样的权限吗？/)
  assert.match(textContent(findDialog()), /取消后返回用户列表/)
  await clickButton(findDialog(), '取消')
  assert.equal(findDialog(), undefined)
  assert.deepEqual(promotions, [])

  await clickButton(root, '升级为管理员')
  find(findDialog(), node => node['aria-label'] === '关闭此对话框').onClick()
  await nextTick()
  assert.equal(findDialog(), undefined)
  assert.deepEqual(promotions, [])
  assert.deepEqual(visibleAccounts(root), [['待升级账号', '普通用户']])

  await clickButton(root, '升级为管理员')
  await clickButton(findDialog(), '确认升级')
  assert.equal(findDialog(), undefined)
  assert.deepEqual(promotions, [['post', '/users/22/promote', undefined]])
  assert.match(textContent(root), /暂无符合条件的账号/)

  await selectRole(root, '全部')
  assert.deepEqual(visibleAccounts(root), [['当前管理员', '管理员'], ['待升级账号', '管理员']])
  assert.doesNotMatch(textContent(root), /升级为管理员/)
  await selectRole(root, '管理员')
  assert.deepEqual(visibleAccounts(root), [['当前管理员', '管理员'], ['待升级账号', '管理员']])
})
