import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import { mount, runtime, catalogRows, nodes, textOf, flush, button } from '../support/modelCatalogPage.mjs'

test('管理员查看版本阶段和诊断，重试失败后恢复按钮并可再次排队', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '版本状态').onClick()
    await flush()
    assert.ok(textOf(root).includes('运行检查失败'))
    assert.ok(textOf(root).includes('private stack'))
    assert.ok(textOf(root).includes('TIMEOUT'))
    assert.ok(textOf(root).includes('可点“重新验证”再次检查原模型包。'))
    runtime.retry = async () => { throw new Error('暂时无法排队') }
    button(root, '重新验证').onClick()
    await flush()
    assert.ok(textOf(root).includes('暂时无法排队'))
    assert.equal(button(root, '重新验证').disabled, false)
    assert.equal(button(root, '重新验证').loading, false)
    runtime.retry = async () => { throw new AxiosError('timeout', AxiosError.ECONNABORTED) }
    button(root, '重新验证').onClick()
    await flush()
    assert.ok(textOf(root).includes('暂时无法确认重新验证请求是否已提交，请先点“刷新状态”核对。'))
    assert.ok(textOf(root).includes('暂时无法重新验证，请点“刷新状态”确认。'))
    assert.equal(button(root, '重新验证').disabled, true)
    button(root, '刷新状态').onClick()
    await flush()
    assert.equal(button(root, '重新验证').disabled, false)
    runtime.retry = async () => {
      runtime.versions = async url => url.endsWith('/diagnostics') ? {
        version_id: 20, version: 'v1', status: 'BUILDING', image_digest: null, identity: {}, attempts: [],
      } : { production_version_id: 20, items: [{ ...catalogRows[0].version, status: 'BUILDING' }] }
      return { status: 'UPLOADING' }
    }
    button(root, '重新验证').onClick()
    await flush()
    assert.ok(textOf(root).includes('正在准备运行环境'))
    assert.equal(button(root, '重新验证'), undefined)
    assert.equal(nodes(root).some(node => node.loading === true), false)
  } finally { app.unmount() }
})

test('普通用户版本页仅查询公开摘要，诊断查询失败与权限撤销后仍可关闭', async () => {
  for (const admin of [false, true]) {
    const { app, root } = await mount(admin)
    try {
      const versions = runtime.versions
      runtime.versions = async url => {
        if (url.endsWith('/diagnostics')) {
          runtime.admin = false
          throw { isAxiosError: true, response: { status: 403, data: { detail: '管理员权限已撤销' } } }
        }
        return versions(url)
      }
      button(root, '版本状态').onClick()
      await flush()
      assert.ok(textOf(root).includes('运行检查失败'))
      assert.equal(textOf(root).includes('private'), false)
      assert.equal(button(root, '重新验证'), undefined)
      if (admin) assert.ok(textOf(root).includes('管理员权限已撤销'))
      assert.equal(button(root, '关闭').disabled, false)
      assert.equal(nodes(root).some(node => node.loading === true), false)
      button(root, '关闭').onClick()
      await flush()
      assert.equal(nodes(root).some(node => node.tag === 'el-dialog'), false)
    } finally { app.unmount() }
  }
})


test('管理员切换生产版本和下线后同步版本标识与目录，历史保留提示可见', async () => {
  const { app, root } = await mount(true)
  try {
    let production = 20
    let offline = false
    const requests = []
    runtime.versions = async url => url.endsWith('/diagnostics') ? {
      version_id: 21, version: 'v2', status: offline ? 'OFFLINE' : 'AVAILABLE', image_digest: 'private', identity: {}, attempts: [],
    } : { production_version_id: production, items: [
      { ...catalogRows[0].version, id: 21, version: 'v2', status: offline ? 'OFFLINE' : 'AVAILABLE' },
      catalogRows[0].version,
    ] }
    runtime.manage = async url => {
      requests.push(url)
      production = url.endsWith('/production') ? 21 : null
      offline = url.endsWith('/offline')
      return { production_version_id: production }
    }
    button(root, '版本状态').onClick()
    await flush()
    assert.ok(textOf(root).includes('历史结果'))
    assert.ok(textOf(root).includes('生产版本'))
    button(root, '设为生产版本').onClick()
    await flush()
    assert.deepEqual(requests, ['/models/15/versions/21/production'])
    assert.equal(runtime.queries.length, 2)
    const cells = nodes(root).filter(node => node.tag === 'cell')
    assert.ok(cells.some(node => textOf(node).includes('v2') && textOf(node).includes('生产版本')))
    button(root, '下线版本').onClick()
    await flush()
    assert.deepEqual(requests, ['/models/15/versions/21/production', '/models/15/versions/21/offline'])
    assert.ok(textOf(root).includes('已下线'))
    assert.equal(runtime.queries.length, 3)
  } finally { app.unmount() }
})

test('版本切换失败恢复按钮可重试；权限撤销后隐藏管理入口并保留错误', async () => {
  const { app, root } = await mount(true)
  try {
    runtime.versions = async url => url.endsWith('/diagnostics') ? {
      version_id: 21, version: 'v2', status: 'AVAILABLE', image_digest: 'private', identity: {}, attempts: [],
    } : { production_version_id: null, items: [{ ...catalogRows[0].version }] }
    let rejectRequest
    runtime.manage = () => new Promise((_, reject) => { rejectRequest = reject })
    button(root, '版本状态').onClick()
    await flush()
    button(root, '设为生产版本').onClick()
    await flush()
    assert.equal(button(root, '设为生产版本').disabled, true)
    rejectRequest({ isAxiosError: true, response: { status: 409, data: { detail: '版本状态已改变' } } })
    await flush()
    assert.ok(textOf(root).includes('版本状态已改变'))
    assert.equal(button(root, '设为生产版本').disabled, false)
    runtime.admin = false
    runtime.manage = async () => { throw { isAxiosError: true, response: { status: 403, data: { detail: '管理员权限已撤销' } } } }
    button(root, '设为生产版本').onClick()
    await flush()
    assert.ok(textOf(root).includes('管理员权限已撤销'))
    assert.equal(button(root, '设为生产版本'), undefined)
    assert.equal(button(root, '下线版本'), undefined)
    assert.equal(button(root, '关闭').disabled, false)
  } finally { app.unmount() }
})

test('普通用户可看生产标识但不能切换或下线版本', async () => {
  const { app, root } = await mount()
  try {
    runtime.versions = async () => ({ production_version_id: 20, items: [catalogRows[0].version] })
    button(root, '版本状态').onClick()
    await flush()
    const dialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.ok(textOf(dialog).includes('生产版本'))
    assert.equal(button(root, '设为生产版本'), undefined)
    assert.equal(button(root, '下线版本'), undefined)
  } finally { app.unmount() }
})


for (const outcome of ['success', 'failure']) {
  test(`生产变更延迟响应时阻止全部关闭入口，${outcome}后恢复关闭`, async () => {
    const { app, root } = await mount(true)
    try {
      let production = 20
      const list = runtime.list
      runtime.list = async params => {
        const result = await list(params)
        result.items = result.items.map(item => item.id === 15 ? {
          ...item, production_version_id: production,
          version: { ...catalogRows[0].version, id: production, version: production === 20 ? 'v1' : 'v2' },
        } : item)
        return result
      }
      runtime.versions = async url => url.endsWith('/diagnostics') ? {
        version_id: 21, version: 'v2', status: 'AVAILABLE', image_digest: 'private', identity: {}, attempts: [],
      } : { production_version_id: production, items: [
        { ...catalogRows[0].version, id: 21, version: 'v2' }, catalogRows[0].version,
      ] }
      let resolveRequest, rejectRequest
      runtime.manage = () => new Promise((resolve, reject) => { resolveRequest = resolve; rejectRequest = reject })
      button(root, '版本状态').onClick()
      await flush()
      button(root, '设为生产版本').onClick()
      await flush()
      // Exercise the actual footer close callback while the mutation is pending.
      button(root, '关闭').onClick()
      await flush()
      let dialog = nodes(root).find(node => node.tag === 'el-dialog')
      assert.notEqual(dialog, undefined)
      assert.equal(button(root, '关闭').disabled, true)
      assert.equal(dialog['show-close'], false)
      assert.equal(dialog['close-on-click-modal'], false)
      assert.equal(dialog['close-on-press-escape'], false)
      let closeHookCompleted = false
      dialog['before-close'](() => { closeHookCompleted = true })
      dialog['onUpdate:modelValue'](false)
      await flush()
      assert.equal(closeHookCompleted, false)
      assert.notEqual(nodes(root).find(node => node.tag === 'el-dialog'), undefined)
      assert.equal(runtime.queries.length, 1)
      if (outcome === 'success') {
        production = 21
        resolveRequest({ production_version_id: 21 })
      } else {
        rejectRequest({ isAxiosError: true, response: { status: 409, data: { detail: '生产版本切换失败' } } })
      }
      await flush()
      assert.equal(button(root, '关闭').disabled, false)
      dialog = nodes(root).find(node => node.tag === 'el-dialog')
      assert.equal(dialog['show-close'], true)
      assert.equal(dialog['close-on-click-modal'], true)
      assert.equal(dialog['close-on-press-escape'], true)
      dialog['before-close'](() => { closeHookCompleted = true })
      assert.equal(closeHookCompleted, true)
      if (outcome === 'success') {
        assert.equal(runtime.queries.length, 2)
        assert.ok(textOf(root).includes('v2 · PyTorch'))
        assert.ok(nodes(root).filter(node => node.tag === 'cell').some(node => textOf(node).includes('v2') && textOf(node).includes('生产版本')))
      } else {
        assert.ok(textOf(root).includes('生产版本切换失败'))
        assert.equal(runtime.queries.length, 1)
      }
      button(root, '关闭').onClick()
      await flush()
      assert.equal(nodes(root).some(node => node.tag === 'el-dialog'), false)
    } finally { app.unmount() }
  })
}
