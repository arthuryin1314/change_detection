import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { RouterView } from 'vue-router'
import {
  clickButton, descendants, ElMessageBox, errors, fillInput, find, legacyPassword,
  mountPage, registrationError, textContent,
} from '../support/accountPage.mjs'

const employee = {
  id: 8, username: '员工', telNum: '13800000002', is_admin: false, phone_verified: false,
}
const catalogOptions = { renderCatalog: true }
const isCatalogSearch = node => node.tag === 'input' && node['aria-label'] === '搜索影像名称'

async function signIn(root, telNum = employee.telNum) {
  await fillInput(root, node => node.placeholder === '请输入手机号', telNum)
  await fillInput(root, node => node.placeholder === '请输入密码', legacyPassword)
  await clickButton(root, '登录')
}

function imagePage(items = []) {
  return { items, total: items.length, page: 1, pageSize: 10, totalPages: Number(items.length > 0) }
}

test('登录导航确认后在目录渲染前查询本人第一页，页面复用该请求', async context => {
  const login = Promise.withResolvers()
  const navigation = Promise.withResolvers()
  const firstPage = Promise.withResolvers()
  const requests = []
  const { root, router } = await mountPage(context, RouterView, '/login', config => {
    if (config.url === '/users/login') return login.promise
    assert.equal(config.url, '/images')
    requests.push({
      token: config.headers.Authorization,
      query: config.params,
      visibleSearch: [...descendants(root)].some(isCatalogSearch),
    })
    return firstPage.promise
  }, undefined, [], catalogOptions)
  router.beforeResolve(to => {
    if (to.name === 'Database') return navigation.promise
  })

  await signIn(root)
  assert.deepEqual(requests, [])
  login.resolve({ token: 'employee-token', userInfo: employee })
  await setImmediate()
  assert.equal(router.currentRoute.value.name, 'Login')
  assert.deepEqual(requests, [])

  navigation.resolve()
  await setImmediate()
  assert.equal(router.currentRoute.value.name, 'Database')
  assert.match(textContent(root), /正在查询影像/)
  assert.deepEqual(requests, [{ token: 'Bearer employee-token', query: { page: 1, pageSize: 10 }, visibleSearch: false }])

  firstPage.resolve(imagePage([{ id: 1, image_name: '本人影像' }]))
  await setImmediate()
  assert.match(textContent(root), /本人影像/)
  assert.equal(requests.length, 1)
})

test('首屏查询失败时保留错误和重试，重试可以得到明确的空列表', async context => {
  const requests = []
  const { root } = await mountPage(context, RouterView, '/login', config => {
    if (config.url === '/users/login') return { token: 'employee-token', userInfo: employee }
    assert.equal(config.url, '/images')
    requests.push(config.params)
    if (requests.length === 1) throw registrationError(config, 500, '影像目录暂时不可用')
    return imagePage()
  }, undefined, [], catalogOptions)

  await signIn(root)
  assert.match(textContent(root), /重试查询影像/)
  assert.doesNotMatch(textContent(root), /正在查询影像|暂无影像/)
  assert.deepEqual(errors, ['系统出现故障，请联系开发人员'])
  assert.equal(requests.length, 1)

  await clickButton(root, '重试查询影像')
  assert.match(textContent(root), /暂无影像/)
  assert.doesNotMatch(textContent(root), /正在查询影像|重试查询影像/)
  assert.deepEqual(requests, [{ page: 1, pageSize: 10 }, { page: 1, pageSize: 10 }])
})

test('首屏查询未结束时可搜索和打开上传，迟到的首屏结果不覆盖搜索结果', async context => {
  const firstPage = Promise.withResolvers()
  const requests = []
  const { root } = await mountPage(context, RouterView, '/login', config => {
    if (config.url === '/users/login') return { token: 'employee-token', userInfo: employee }
    assert.equal(config.url, '/images')
    requests.push(config.params)
    return config.params.keyword ? imagePage([{ id: 2, image_name: '湿地影像' }]) : firstPage.promise
  }, undefined, [], catalogOptions)

  await signIn(root)
  await clickButton(root, '上传影像')
  find(root, node => node.tag === 'el-dialog' && node.title === '上传影像')

  context.mock.timers.enable({ apis: ['setTimeout'] })
  await fillInput(root, isCatalogSearch, '湿地')
  context.mock.timers.tick(400)
  await setImmediate()
  assert.match(textContent(root), /湿地影像/)
  firstPage.resolve(imagePage([{ id: 1, image_name: '首页旧影像' }]))
  await setImmediate()
  assert.match(textContent(root), /湿地影像/)
  assert.doesNotMatch(textContent(root), /首页旧影像/)
  assert.deepEqual(requests, [{ page: 1, pageSize: 10 }, { page: 1, pageSize: 10, keyword: '湿地' }])
})

test('退出后换账号时，迟到的旧目录和旧会话错误均不影响新目录', async context => {
  const oldPage = Promise.withResolvers()
  const oldSearch = Promise.withResolvers()
  const otherEmployee = { ...employee, id: 9, telNum: '13800000003' }
  const requests = []
  const { root, router } = await mountPage(context, RouterView, '/login', async config => {
    if (config.url === '/users/login') {
      return JSON.parse(config.data).telNum === employee.telNum
        ? { token: 'employee-token', userInfo: employee }
        : { token: 'other-token', userInfo: otherEmployee }
    }
    if (config.url === '/users/logout') return null
    assert.equal(config.url, '/images')
    requests.push(config.headers.Authorization)
    if (config.headers.Authorization === 'Bearer other-token') {
      return imagePage([{ id: 9, image_name: '新账号影像' }])
    }
    if (config.params.keyword) {
      await oldSearch.promise
      throw registrationError(config, 401, '登录过期')
    }
    return oldPage.promise
  }, undefined, [], catalogOptions)
  ElMessageBox.confirm = async () => {}
  context.after(() => { delete ElMessageBox.confirm })

  await signIn(root)
  context.mock.timers.enable({ apis: ['setTimeout'] })
  await fillInput(root, isCatalogSearch, '旧影像')
  context.mock.timers.tick(400)
  await setImmediate()
  context.mock.timers.reset()
  await find(root, node => node.tag === 'el-dropdown').onCommand('logout')
  assert.equal(router.currentRoute.value.name, 'Login')

  await signIn(root, otherEmployee.telNum)
  assert.match(textContent(root), /新账号影像/)
  oldPage.resolve(imagePage([{ id: 8, image_name: '旧账号影像' }]))
  oldSearch.resolve()
  await setImmediate()
  assert.match(textContent(root), /新账号影像/)
  assert.doesNotMatch(textContent(root), /旧账号影像/)
  assert.equal(router.currentRoute.value.name, 'Database')
  assert.deepEqual(errors, [])
  assert.deepEqual(requests, ['Bearer employee-token', 'Bearer employee-token', 'Bearer other-token'])
})

test('当前会话的首屏查询返回过期时回到登录，重新登录后读取新目录', async context => {
  const requests = []
  const { root, router } = await mountPage(context, RouterView, '/login', config => {
    if (config.url === '/users/login') {
      return { token: requests.length ? 'new-token' : 'expired-token', userInfo: employee }
    }
    assert.equal(config.url, '/images')
    requests.push(config.headers.Authorization)
    if (config.headers.Authorization === 'Bearer expired-token') {
      throw registrationError(config, 401, '登录过期')
    }
    return imagePage()
  }, undefined, [], catalogOptions)

  await signIn(root)
  assert.equal(router.currentRoute.value.name, 'Login')
  assert.deepEqual(errors, ['登录已过期，请重新登录'])

  await signIn(root)
  assert.equal(router.currentRoute.value.name, 'Database')
  assert.match(textContent(root), /暂无影像/)
  assert.deepEqual(requests, ['Bearer expired-token', 'Bearer new-token'])
})
