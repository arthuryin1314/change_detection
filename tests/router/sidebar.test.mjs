import assert from 'node:assert/strict'
import test from 'node:test'
import { RouterView } from 'vue-router'
import { descendants, mountPage, textContent, warnings } from '../support/accountPage.mjs'

const member = { id: 9, username: 'Member', telNum: '13800000003', is_admin: false, phone_verified: false }
const memberSession = { token: 'member-token', userInfo: member }

test('T03-13 只配置路由即可在侧栏新增入口，菜单名称默认使用页面标题', async context => {
  const component = { render: () => null }
  const { root } = await mountPage(context, RouterView, '/fixture', config => {
    assert.equal(config.url, '/users/info')
    return member
  }, memberSession, [
    { path: 'fixture', component, meta: { title: '新增影像页', menu: { order: 15 } } },
    { path: 'fixture-history', component, meta: { title: '新增影像历史' } },
  ])

  const items = [...descendants(root)].filter(node => node.tag === 'el-menu-item')
  const indexes = items.map(item => item.index)
  const fixture = items.find(item => item.index === '/fixture')
  assert.ok(fixture, '具有菜单元数据的新路由应显示在侧栏')
  assert.equal(textContent(fixture), '新增影像页')
  assert.ok(indexes.indexOf('/fixture') > indexes.indexOf('/database'))
  assert.ok(indexes.indexOf('/fixture') < indexes.indexOf('/modelDatabase'))
  assert.ok(!indexes.includes('/fixture-history'))
})

test('T03-13 进入隐藏的历史页后继续选中来源菜单，并使用历史页自己的面包屑', async context => {
  const component = { render: () => null }
  const { root, router } = await mountPage(context, RouterView, '/fixture', config => {
    assert.equal(config.url, '/users/info')
    return member
  }, memberSession, [
    { path: 'fixture', component, meta: { title: '页面标题', menu: { name: '菜单名称', order: 15 } } },
    { path: 'fixture-history', component, meta: { title: '历史标题' } },
  ])

  await router.push('/fixture-history?page=2&resultId=41&mode=binary')
  const nodes = [...descendants(root)]
  assert.equal(nodes.find(node => node.tag === 'el-menu')['default-active'], '/fixture')
  assert.deepEqual(nodes.filter(node => node.tag === 'el-breadcrumb-item').map(textContent), ['首页', '历史标题'])
})

test('T04-11 仅配置管理员权限的新增路由在普通账号的侧栏隐去，直达也被拦截', async context => {
  const { root, router } = await mountPage(context, RouterView, '/fixture-admin', config => {
    assert.equal(config.url, '/users/info')
    return member
  }, memberSession, [{
    path: '/fixture-admin',
    component: { render: () => null },
    meta: { title: '新增管理页', menu: { order: 55 }, requiresAdmin: true },
  }])

  assert.equal(router.currentRoute.value.path, '/database')
  assert.doesNotMatch(textContent(root), /新增管理页/)
  assert.deepEqual([...warnings], ['仅管理员可访问“新增管理页”，当前账号无此权限。'])
})

test('T04-11 用户管理保留原提示，缺少页面标题的管理子路由使用通用提示', async context => {
  const { router } = await mountPage(context, RouterView, '/userManagement', config => {
    assert.equal(config.url, '/users/info')
    return member
  }, memberSession, [{
    path: '/fixture-section',
    meta: { title: '管理业务' },
    children: [{
      path: 'untitled',
      component: { render: () => null },
      meta: { requiresAdmin: true },
    }],
  }])

  assert.deepEqual([...warnings], ['仅管理员可访问“用户管理”，当前账号无此权限。'])
  await router.push('/fixture-section/untitled')
  assert.equal(router.currentRoute.value.path, '/database')
  assert.deepEqual([...warnings], ['仅管理员可访问“用户管理”，当前账号无此权限。', '仅管理员可访问“该页面”，当前账号无此权限。'])
})
