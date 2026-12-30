import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import { mount, runtime, catalogRows, managedVersion, nodes, textOf, flush, button } from '../support/modelCatalogPage.mjs'

test('管理员可区分验证结果和使用状态，验证通过但没有当前版本时等待手动启用', async () => {
  const { app, root } = await mount(true)
  try {
    const base = catalogRows[0].version
    runtime.versions = async url => url.endsWith('/diagnostics') ? {
      version_id: 20, version: 'v1', status: 'AVAILABLE', image_digest: 'test-image', identity: {}, attempts: [],
    } : { production_version_id: null, items: [
      { ...base, validation_status: 'PASSED', usage_status: 'INACTIVE', allowed_actions: ['set_current', 'offline'] },
      { ...base, id: 21, version: 'v2', status: 'VALIDATING', validation_status: 'PENDING', usage_status: 'INACTIVE', allowed_actions: [] },
      { ...base, id: 22, version: 'v3', status: 'VALIDATION_FAILED', validation_status: 'FAILED', usage_status: 'INACTIVE', allowed_actions: [] },
      { ...base, id: 23, version: 'v4', status: 'OFFLINE', validation_status: 'PASSED', usage_status: 'OFFLINE', allowed_actions: ['restore'] },
    ] }
    button(root, '版本状态').onClick()
    await flush()
    const dialog = nodes(root).find(node => node.tag === 'el-dialog')
    const columns = nodes(dialog).filter(node => node.tag === 'el-table-column')
    const validation = columns.find(node => node.label === '验证状态')
    const usage = columns.find(node => node.label === '使用状态')
    assert.ok(validation)
    assert.ok(usage)
    assert.deepEqual(validation.children.map(textOf), ['验证通过', '验证中', '验证失败', '验证通过'])
    assert.deepEqual(usage.children.map(textOf), ['尚未启用', '尚未启用', '尚未启用', '已停用'])
    assert.match(textOf(dialog), /当前没有可用版本/)
  } finally { app.unmount() }
})

test('进度查看显示停用和不可用的当前版本，管理员页面不渲染排查信息', async () => {
  const { app, root } = await mount(true)
  try {
    const version = managedVersion({ ...catalogRows[0].version, status: 'OFFLINE' }, 'OFFLINE', ['restore'])
    const unavailableCurrent = managedVersion({ ...catalogRows[0].version, id: 21, version: 'v2', availability: 'UNAVAILABLE' }, 'CURRENT', ['offline'])
    runtime.versions = async url => {
      if (url.endsWith('/21/diagnostics')) return {
        version_id: 21, version: 'v2', status: 'AVAILABLE', image_digest: null, identity: {}, attempts: [],
      }
      if (url.endsWith('/20/diagnostics')) return {
        version_id: version.id, version: version.version, status: 'OFFLINE', image_digest: 'sha256:verified-image',
        identity: { package_sha256: 'package-hash' }, attempts: [{ id: 40, stage: 'AVAILABLE', image_digest: 'sha256:verified-image',
          logs: 'raw worker log', failure: null, result: null, started_at: '2026-10-25T02:03:04Z', finished_at: '2026-10-25T02:03:05Z' }],
      }
      return { production_version_id: 21, items: [version, unavailableCurrent] }
    }
    button(root, '版本状态').onClick()
    await flush()
    const details = nodes(root).find(node => node.tag === 'section')
    assert.match(textOf(details), /通过运行验证.*识别精度需另行评估/)
    assert.match(textOf(details), /已停用.*恢复为当前版本/)
    assert.doesNotMatch(textOf(details), /排查信息|sha256:|package-hash|尝试 40|AVAILABLE|2026-10-25|raw worker log/)
    assert.equal(nodes(details).some(node => node.tag === 'details' || node.tag === 'pre'), false)

    button(root, '查看进度').onClick()
    await flush()
    assert.match(textOf(details), /版本 v2.*当前版本，暂时无法接收新任务/)
    assert.doesNotMatch(textOf(details), /v1|sha256:verified-image|恢复为当前版本|新任务将使用/)
  } finally { app.unmount() }
})

test('管理员查看中文版的验证失败原因，重试失败后可再次排队', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '版本状态').onClick()
    await flush()
    const overview = nodes(root).find(node => node.tag === 'section')
    assert.match(textOf(overview), /运行检查失败.*验证超时.*可点“重新验证”再次检查原模型包/)
    assert.doesNotMatch(textOf(overview), /排查信息|private stack|TIMEOUT/)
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
      } : { production_version_id: null, items: [managedVersion({ ...catalogRows[0].version, status: 'BUILDING' }, 'INACTIVE', [], 'PENDING')] }
      return { status: 'UPLOADING' }
    }
    button(root, '重新验证').onClick()
    await flush()
    assert.ok(textOf(root).includes('正在准备运行环境'))
    assert.equal(button(root, '重新验证'), undefined)
    assert.equal(nodes(root).some(node => node.loading === true), false)
  } finally { app.unmount() }
})

test('未知验证失败显示中文下一步，确认前仍禁止重新验证', async () => {
  const { app, root } = await mount(true)
  try {
    const readVersions = runtime.versions
    runtime.versions = async url => {
      const result = await readVersions(url)
      if (url.endsWith('/diagnostics')) {
        result.attempts[0].finished_at = null
        result.attempts[0].failure = { code: 'FUTURE_ERROR', message: 'English traceback: internal/path.py; 模型加载失败 raw config' }
      }
      return result
    }
    button(root, '版本状态').onClick()
    await flush()
    const overview = nodes(root).find(node => node.tag === 'section')
    assert.match(textOf(overview), /暂时无法确认失败原因.*请点“刷新状态”确认/)
    assert.doesNotMatch(textOf(overview), /FUTURE_ERROR|traceback|internal\/path|raw config|排查信息/)
    assert.equal(button(root, '重新验证'), undefined)
  } finally { app.unmount() }
})

test('重新验证已受理但状态查询断网时保留排队状态，刷新后恢复实际进度', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '版本状态').onClick()
    await flush()
    runtime.retry = async () => {
      runtime.versions = async () => { throw new AxiosError('Network Error', 'ERR_NETWORK') }
      return { status: 'UPLOADING' }
    }
    button(root, '重新验证').onClick()
    await flush()
    assert.match(textOf(root), /等待准备运行环境/)
    assert.match(textOf(root), /请点“刷新状态”再查一次/)
    assert.doesNotMatch(textOf(root), /验证超时|运行检查失败/)
    assert.equal(button(root, '重新验证'), undefined)
    runtime.versions = async () => ({
      production_version_id: null,
      items: [managedVersion({ ...catalogRows[0].version, status: 'BUILDING' }, 'INACTIVE', [], 'PENDING')],
    })
    button(root, '刷新状态').onClick()
    await flush()
    assert.match(textOf(root), /正在准备运行环境/)
    assert.doesNotMatch(textOf(root), /请点“刷新状态”再查一次/)
  } finally { app.unmount() }
})

test('拒绝未知阶段和缺少步骤的进度回包，刷新可读回合法版本', async () => {
  const { app, root } = await mount(true)
  try {
    const version = managedVersion(catalogRows[0].version, 'INACTIVE', ['set_current'])
    const progress = { phase: 'COMPLETED', state: 'COMPLETED', attempt_id: 12, updated_at: null, steps: [], waiting: null, failure: null }
    let receivedProgress = { ...progress, phase: 'UNKNOWN' }
    runtime.versions = async () => ({
      production_version_id: null,
      items: [{ ...version, validation_progress: receivedProgress }],
    })
    button(root, '版本状态').onClick()
    await flush()
    assert.match(textOf(root), /请点“刷新状态”再查一次/)
    assert.equal(button(root, '设为当前版本'), undefined)
    receivedProgress = { ...progress, steps: undefined }
    button(root, '刷新状态').onClick()
    await flush()
    assert.match(textOf(root), /请点“刷新状态”再查一次/)
    receivedProgress = progress
    button(root, '刷新状态').onClick()
    await flush()
    assert.match(textOf(root), /通过运行验证/)
    assert.ok(button(root, '设为当前版本'))
    assert.doesNotMatch(textOf(root), /请点“刷新状态”再查一次/)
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
      const dialog = nodes(root).find(node => node.tag === 'el-dialog')
      assert.match(textOf(dialog), /当前没有可用版本/)
      assert.doesNotMatch(textOf(dialog), /v1|验证失败/)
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


test('管理员确认切换及停用影响后更新版本和目录，停用当前后无替代版本', async () => {
  const { app, root } = await mount(true)
  try {
    let production = 20
    let offline = false
    const requests = []
    runtime.versions = async url => url.endsWith('/diagnostics') ? {
      version_id: 21, version: 'v2', status: offline ? 'OFFLINE' : 'AVAILABLE', image_digest: 'private', identity: {}, attempts: [],
    } : { production_version_id: production, items: [21, 20].map(id => {
      const stopped = id === 21 && offline
      return { ...catalogRows[0].version, id, version: id === 21 ? 'v2' : 'v1',
        status: stopped ? 'OFFLINE' : 'AVAILABLE', validation_status: 'PASSED',
        usage_status: stopped ? 'OFFLINE' : id === production ? 'CURRENT' : 'INACTIVE',
        allowed_actions: stopped ? ['restore'] : id === production ? ['offline'] : ['set_current', 'offline'],
      }
    }) }
    runtime.manage = async url => {
      requests.push(url)
      production = url.endsWith('/production') ? 21 : null
      offline = url.endsWith('/offline')
      return { production_version_id: production }
    }
    button(root, '版本状态').onClick()
    await flush()
    assert.match(textOf(root), /当前使用/)
    const confirmation = Promise.withResolvers()
    runtime.confirm = (...args) => { runtime.confirmations.push(args); return confirmation.promise }
    button(root, '设为当前版本').onClick()
    await flush()
    assert.deepEqual(requests, [])
    assert.match(runtime.confirmations[0][0], /新任务将使用 v2/)
    assert.match(runtime.confirmations[0][0], /已受理任务和历史结果保留原版本/)
    confirmation.reject('cancel')
    await flush()
    assert.deepEqual(requests, [])
    runtime.confirm = async (...args) => { runtime.confirmations.push(args) }
    button(root, '设为当前版本').onClick()
    await flush()
    assert.deepEqual(requests, ['/models/15/versions/21/production'])
    assert.equal(runtime.queries.length, 2)
    const cells = nodes(root).filter(node => node.tag === 'cell')
    assert.ok(cells.some(node => textOf(node).includes('v2') && textOf(node).includes('当前版本')))
    button(root, '停用版本').onClick()
    await flush()
    assert.deepEqual(requests, ['/models/15/versions/21/production', '/models/15/versions/21/offline'])
    assert.match(runtime.confirmations[2][0], /暂时不能用此模型新建任务/)
    assert.match(runtime.confirmations[2][0], /失败任务暂时无法重试/)
    assert.match(textOf(root), /当前没有可用版本/)
    assert.match(textOf(root), /已停用/)
    assert.equal(runtime.queries.length, 3)
  } finally { app.unmount() }
})

test('恢复被明确拒绝后可重试，权限撤销后隐藏非当前版本与管理入口', async () => {
  const { app, root } = await mount(true)
  try {
    const off = { ...catalogRows[0].version, version: 'v2-private', status: 'OFFLINE' }
    runtime.versions = async url => url.endsWith('/diagnostics') ? {
      version_id: 20, version: off.version, status: 'OFFLINE', image_digest: 'private', identity: {}, attempts: [],
    } : { production_version_id: null, items: runtime.admin ? [managedVersion(off, 'OFFLINE', ['restore'])] : [] }
    let rejectRequest
    runtime.manage = () => new Promise((_, reject) => { rejectRequest = reject })
    button(root, '版本状态').onClick()
    await flush()
    button(root, '恢复为当前版本').onClick()
    await flush()
    assert.equal(button(root, '恢复为当前版本').disabled, true)
    assert.match(runtime.confirmations[0][0], /文件完整且原验证仍有效.*恢复为当前版本/)
    rejectRequest({ isAxiosError: true, response: { status: 409, data: { detail: '模型运行文件已变化，请追加版本' } } })
    await flush()
    assert.match(textOf(root), /模型运行文件已变化，请追加版本/)
    assert.match(textOf(root), /已停用/)
    assert.equal(button(root, '恢复为当前版本').disabled, false)
    runtime.admin = false
    runtime.manage = async () => { throw { isAxiosError: true, response: { status: 403, data: { detail: '管理员权限已撤销' } } } }
    button(root, '恢复为当前版本').onClick()
    await flush()
    assert.ok(textOf(root).includes('管理员权限已撤销'))
    assert.equal(button(root, '恢复为当前版本'), undefined)
    assert.doesNotMatch(textOf(root), /v2-private|查看诊断|已验证镜像/)
    assert.equal(button(root, '关闭').disabled, false)
  } finally { app.unmount() }
})

test('恢复回执中断时阻止再次恢复，刷新确认后同步当前版本与目录', async () => {
  const { app, root } = await mount(true)
  try {
    let production = null
    let writes = 0
    const versionState = () => production === null
      ? managedVersion({ ...catalogRows[0].version, status: 'OFFLINE' }, 'OFFLINE', ['restore'])
      : managedVersion(catalogRows[0].version, 'CURRENT', ['offline'])
    runtime.versions = async url => url.endsWith('/diagnostics') ? {
      version_id: 20, version: 'v1', status: versionState().status, image_digest: null, identity: {}, attempts: [],
    } : { production_version_id: production, items: [versionState()] }
    runtime.manage = async url => {
      assert.equal(url, '/models/15/versions/20/restore')
      writes += 1
      production = 20
      throw new AxiosError('timeout', AxiosError.ECONNABORTED)
    }
    button(root, '版本状态').onClick()
    await flush()
    button(root, '恢复为当前版本').onClick()
    await flush()
    assert.match(textOf(root), /暂时无法确认是否已恢复版本/)
    assert.equal(button(root, '恢复为当前版本').disabled, true)
    button(root, '恢复为当前版本').onClick()
    assert.equal(writes, 1)
    button(root, '刷新状态').onClick()
    await flush()
    assert.match(textOf(root), /当前使用/)
    assert.equal(button(root, '恢复为当前版本'), undefined)
    assert.equal(runtime.queries.length, 2)
  } finally { app.unmount() }
})

test('员工只能看到当前版本的输入要求及可用状态', async () => {
  const { app, root } = await mount()
  try {
    runtime.versions = async () => ({ production_version_id: 20, items: [catalogRows[0].version] })
    button(root, '版本状态').onClick()
    await flush()
    const dialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.match(textOf(dialog), /当前版本/)
    assert.equal(button(root, '设为当前版本'), undefined)
    assert.equal(button(root, '停用版本'), undefined)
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
      ].map(version => version.id === production
        ? managedVersion(version, 'CURRENT', ['offline'])
        : managedVersion(version, 'INACTIVE', ['set_current', 'offline'])) }
      let resolveRequest, rejectRequest
      runtime.manage = () => new Promise((resolve, reject) => { resolveRequest = resolve; rejectRequest = reject })
      button(root, '版本状态').onClick()
      await flush()
      button(root, '设为当前版本').onClick()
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
        assert.ok(nodes(root).filter(node => node.tag === 'cell').some(node => textOf(node).includes('v2') && textOf(node).includes('当前版本')))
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
