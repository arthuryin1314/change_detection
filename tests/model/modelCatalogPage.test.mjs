import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import { mount, runtime, catalogRows, managedVersion, nodes, textOf, flush, button } from '../support/modelCatalogPage.mjs'

test('消息跳转直接打开并选中指定模型版本，不受模型列表当前页限制', async () => {
  const { app, root, router } = await mount(true)
  const requests = []
  try {
    runtime.versions = async url => {
      requests.push(url)
      return {
        production_version_id: 20,
        items: [
          managedVersion({ ...catalogRows[0].version, version: 'v1' }, 'CURRENT', []),
          managedVersion({ ...catalogRows[0].version, id: 25, version: 'v3' }, 'INACTIVE', []),
        ],
      }
    }
    await router.push({ name: 'modelDatabase', query: { modelId: '75', versionId: '25' } })
    await flush()
    assert.deepEqual(requests, ['/models/75/versions'])
    const dialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.match(textOf(dialog), /正在查看.*版本 v3/)
  } finally { app.unmount() }
})

test('模型验证结果到达时用当前筛选和页码刷新目录，关闭提醒不触发第二次刷新', async () => {
  const { app, root, notifications } = await mount(true)
  try {
    await notifications.refresh()
    const select = nodes(root).find(node => node.tag === 'el-select')
    select['onUpdate:modelValue']('land-cover')
    nodes(root).find(node => node.tag === 'el-pagination').onCurrentChange(2)
    await flush()
    const activeQuery = runtime.queries.at(-1)
    const queryCount = runtime.queries.length
    assert.equal(activeQuery.page, 2)
    runtime.notice = {
      id: 1, operation_type: 'model_validation', outcome: 'success', title: '土地 A v2 验证通过，尚未启用',
      reason: null, created_at: '2026-12-25T00:00:00Z', read_at: null,
    }
    await notifications.refresh()
    await flush()
    assert.equal(runtime.queries.length, queryCount + 1)
    assert.deepEqual(runtime.queries.at(-1), activeQuery)
    notifications.dismiss(1)
    await flush()
    assert.equal(runtime.queries.length, queryCount + 1)
  } finally { app.unmount() }
})

test('失败消息先打开版本详情，目录权限稍后确认仍显示当次失败原因和重新验证', async () => {
  let openCatalog
  const { app, root, router } = await mount(true, () => new Promise(resolve => { openCatalog = resolve }))
  try {
    await router.push({ name: 'modelDatabase', query: { modelId: '15', versionId: '20' } })
    await flush()
    assert.doesNotMatch(textOf(root), /模型验证超时|重新验证/)
    openCatalog({ total: 1, items: [catalogRows[0]], can_manage: true })
    await flush()
    assert.match(textOf(root), /模型验证超时/)
    assert.ok(button(root, '重新验证'))
  } finally { app.unmount() }
})

test('员工模型库展示用途、当前版本及输入要求，无当前版本时提供可用性提示', async () => {
  const { app, root } = await mount()
  try {
    const publicVersion = { ...catalogRows[1].version }
    delete publicVersion.framework
    runtime.list = async () => ({ total: 2, can_manage: false, items: [
      { ...catalogRows[0], production_version_id: null, version: null, availability: 'UNAVAILABLE' },
      { ...catalogRows[1], version: publicVersion, availability: 'AVAILABLE' },
    ] })
    runtime.versions = async url => {
      assert.equal(url, '/models/16/versions')
      return { production_version_id: publicVersion.id, items: [publicVersion] }
    }
    nodes(root).find(node => node.tag === 'el-pagination').onCurrentChange(1)
    await flush()
    assert.match(textOf(root), /暂无当前版本/)
    assert.match(textOf(root), /暂不可用/)
    assert.match(textOf(root), /可用于二值变化检测/)
    assert.match(textOf(root), /双时相 RGB GeoTIFF.*所需波段 1、2、3/)
    assert.doesNotMatch(textOf(root), /未上传版本|运行检查|生产管理|PyTorch/)

    nodes(root).filter(node => node.tag === 'el-button' && textOf(node).trim() === '版本状态')[1].onClick()
    await flush()
    const dialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.match(textOf(dialog), /v2.*当前版本.*双时相 RGB GeoTIFF/)
    assert.doesNotMatch(textOf(dialog), /诊断|验证状态|停用版本/)
  } finally { app.unmount() }
})

test('删除需确认；取消不发请求，成功删除后刷新目录', async () => {
  const { app, root } = await mount(true)
  try {
    runtime.confirm = async () => { throw 'cancel' }
    button(root, '删除模型').onClick()
    await flush()
    assert.deepEqual(runtime.deletes, [])
    assert.equal(button(root, '删除模型').disabled, false)
    runtime.confirm = async message => { runtime.confirmations.push(message) }
    button(root, '删除模型').onClick()
    await flush()
    assert.equal(runtime.confirmations[0], '确定永久删除“土地 A”及其全部版本、构建记录和上传文件吗？删除后无法恢复。处理中或被历史结果引用的模型无法删除。')
    assert.deepEqual(runtime.deletes, [15])
    assert.deepEqual(runtime.messages, ['模型及全部版本已删除'])
    assert.equal(runtime.queries.length, 2)
  } finally { app.unmount() }
})

test('删除中阻止重复请求；409 展示原因并恢复按钮，允许重试', async () => {
  const { app, root } = await mount(true)
  try {
    let rejectDelete
    runtime.remove = id => {
      runtime.deletes.push(id)
      return new Promise((_, reject) => { rejectDelete = reject })
    }
    button(root, '删除模型').onClick()
    await flush()
    assert.equal(button(root, '删除模型').disabled, true)
    button(root, '删除模型').onClick()
    await flush()
    assert.deepEqual(runtime.deletes, [15])
    rejectDelete({ isAxiosError: true, response: { status: 409, data: { detail: '模型仍在构建中' } } })
    await flush()
    assert.ok(textOf(root).includes('模型仍在构建中'))
    assert.equal(button(root, '删除模型').loading, false)
    assert.equal(button(root, '删除模型').disabled, false)
    assert.equal(runtime.queries.length, 1)
    runtime.remove = async () => ({ cleanup_pending: true })
    button(root, '删除模型').onClick()
    await flush()
    assert.equal(runtime.messages[0], '模型已从模型库删除，无需重复删除。部分文件未能清理，请联系开发人员。')
    assert.equal(runtime.queries.length, 2)
  } finally { app.unmount() }
})

test('删除受引用模型时按版本显示匿名分组、记录数与任务状态，关闭后清除明细', async () => {
  const { app, root } = await mount(true)
  try {
    runtime.remove = async id => {
      runtime.deletes.push(id)
      throw {
        isAxiosError: true,
        response: { status: 409, data: {
          code: 409, message: '模型仍被历史结果引用', data: {
            error_code: 'MODEL_DELETE_REFERENCED',
            versions: [
              { version_id: 20, version: 'v1', accounts: [
                { scope: 'self', records: [
                  { record_type: 'identification_history', count: 3 },
                ] },
                { scope: 'ordinary_users', records: [
                  { record_type: 'classification_comparison_history', count: 2 },
                  { record_type: 'classification_comparison_task', count: 1, status: 'PROCESSING' },
                  { record_type: 'classification_comparison_task', count: 1, status: 'STOPPING' },
                  { record_type: 'identification_task', count: 2, status: 'QUEUED' },
                  { record_type: 'identification_task', count: 1, status: 'RUNNING' },
                  { record_type: 'identification_task', count: 2, status: 'STOPPING' },
                ] },
              ], system_records: [] },
              { version_id: 21, version: 'v2', accounts: [
                { scope: 'other_admins', records: [
                  { record_type: 'binary_change_task', count: 1, status: 'STOPPING' },
                  { record_type: 'identification_cleanup_pending', count: 1 },
                ] },
              ], system_records: [
                { record_type: 'version_processing', count: 1 },
              ] },
            ],
          },
        } },
      }
    }
    button(root, '删除模型').onClick()
    await flush()
    const dialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.ok(dialog, '引用详情应在删除受阻弹窗中显示')
    assert.match(dialog.title, /土地 A/)
    assert.match(textOf(dialog), /模型仍被历史结果引用/)
    const versions = nodes(dialog).filter(node => node.tag === 'section').map(textOf)
    assert.equal(versions.length, 2)
    assert.match(versions[0], /版本 v1.*你.*地物识别历史[：\s]*3 条/)
    assert.match(versions[0], /普通用户合计.*地物分类对比历史[：\s]*2 条/)
    assert.match(versions[0], /地物分类对比任务（处理中）：1 条/)
    assert.match(versions[0], /地物分类对比任务（正在停止）：1 条/)
    assert.match(versions[0], /地物识别任务（排队中）：2 条.*地物识别任务（运行中）：1 条/)
    assert.match(versions[0], /地物识别任务（正在停止）：2 条/)
    assert.doesNotMatch(versions[0], /其他管理员合计/)
    assert.match(versions[1], /其他管理员合计.*二值变化检测任务（正在停止）：1 条/)
    assert.match(versions[1], /版本 v2.*其他管理员合计.*等待清理临时文件的地物识别任务[：\s]*1 条/)
    assert.match(versions[1], /版本处理中[：\s]*1 条/)
    assert.doesNotMatch(versions.join(' '), /undefined/)
    assert.deepEqual(runtime.deletes, [15])
    assert.deepEqual(runtime.messages, [])

    button(dialog, '关闭').onClick()
    await flush()
    runtime.remove = async id => {
      runtime.deletes.push(id)
      return { cleanup_pending: false }
    }
    button(root, '删除模型').onClick()
    await flush()
    assert.deepEqual(runtime.deletes, [15, 15])
    assert.deepEqual(runtime.messages, ['模型及全部版本已删除'])
    assert.equal(nodes(root).some(node => node.tag === 'el-dialog'), false)

    runtime.remove = async id => {
      runtime.deletes.push(id)
      throw {
        isAxiosError: true,
        response: { status: 409, data: {
          code: 409, message: '变化 B 仍被历史结果引用', data: {
            error_code: 'MODEL_DELETE_REFERENCED',
            versions: [{ version_id: 22, version: 'v2', accounts: [
              { scope: 'self', records: [{ record_type: 'binary_change_history', count: 1 }] },
            ], system_records: [] }],
          },
        } },
      }
    }
    const otherModel = nodes(root).filter(node => node.tag === 'el-button' && textOf(node).trim() === '删除模型')[1]
    otherModel.onClick()
    await flush()
    const binaryDialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.match(binaryDialog.title, /变化 B/)
    assert.match(textOf(binaryDialog), /版本 v2.*你.*二值变化检测历史：1 条/)
    assert.doesNotMatch(textOf(binaryDialog), /普通用户合计|其他管理员合计|等待清理临时文件/)
    assert.deepEqual(runtime.deletes, [15, 15, 16])
  } finally { app.unmount() }
})

test('删除时管理员权限撤销会隐藏管理入口并保留错误原因', async () => {
  const { app, root } = await mount(true)
  try {
    runtime.admin = false
    runtime.remove = async () => { throw { isAxiosError: true, response: { status: 403, data: { detail: '管理员权限已撤销' } } } }
    button(root, '删除模型').onClick()
    await flush()
    assert.ok(textOf(root).includes('管理员权限已撤销'))
    assert.equal(button(root, '删除模型'), undefined)
    assert.equal(button(root, '编辑'), undefined)
  } finally { app.unmount() }
})

test('删除当前页最后一个模型后退回上一页', async () => {
  const { app, root } = await mount(true)
  try {
    runtime.list = async params => {
      runtime.queries.push(params)
      return { items: [catalogRows[1]], total: 11, can_manage: true }
    }
    nodes(root).find(node => node.tag === 'el-pagination').onCurrentChange(2)
    await flush()
    button(root, '删除模型').onClick()
    await flush()
    assert.equal(runtime.queries.at(-1).page, 1)
  } finally { app.unmount() }
})

test('普通用户看到动态系统目录，不显示编辑、删除或上传入口', async () => {
  const { app, root } = await mount()
  try {
    assert.ok(textOf(root).includes('土地 A'))
    assert.ok(textOf(root).includes('变化 B'))
    assert.equal(button(root, '上传模型') === undefined, true)
    assert.equal(button(root, '追加版本') === undefined, true)
    assert.equal(button(root, '编辑') === undefined, true)
    assert.equal(button(root, '删除模型') === undefined, true)
  } finally { app.unmount() }
})

test('可用的二值模型在模型目录显示可用于二值变化检测', async () => {
  const { app, root } = await mount()
  try {
    const capabilities = nodes(root).filter(node => node.tag === 'cell').map(node => textOf(node).trim())
    assert.ok(capabilities.includes('可用于二值变化检测'))
    assert.equal(capabilities.filter(value => value === '暂时不能用于识别或检测').length, 1)
  } finally { app.unmount() }
})

test('管理员仅编辑名称、描述和标签，保存成功后刷新目录', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '编辑').onClick()
    await flush()
    const dialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.equal(dialog !== undefined, true)
    const inputs = nodes(dialog).filter(node => node.tag === 'el-input')
    assert.equal(inputs.length, 3)
    inputs[0]['onUpdate:modelValue']('新模型名称')
    inputs[1]['onUpdate:modelValue']('新的描述')
    inputs[2]['onUpdate:modelValue']('生产, RGB')
    button(root, '保存').onClick()
    await flush()
    assert.deepEqual(runtime.updates, [{ id: 15, payload: { model_name: '新模型名称', description: '新的描述', tags: ['生产', 'RGB'] } }])
    assert.equal(runtime.queries.length, 2)
    assert.equal(nodes(root).some(node => node.tag === 'el-dialog'), false)
    assert.deepEqual(runtime.messages, ['目录信息已更新'])
  } finally { app.unmount() }
})

test('模型资料先显示填写限制，定位错误并用原输入完成一次保存', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '编辑').onClick()
    await flush()
    const dialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.match(textOf(dialog), /去掉首尾空格后 2～40 个字符/)
    assert.match(textOf(dialog), /选填，最多 200 个字符/)
    assert.match(textOf(dialog), /最多 20 个，每个 1～40 个字符/)
    assert.match(textOf(dialog), /保存后更新模型仓库中的资料/)
    const [name, description, tags] = nodes(dialog).filter(node => node.tag === 'el-input')
    assert.ok([name, description].every(node => node.maxlength === undefined))
    name['onUpdate:modelValue'](' 🛰 ')
    description['onUpdate:modelValue']('🌏'.repeat(200))
    tags['onUpdate:modelValue']('🛰'.repeat(40))
    button(root, '保存').onClick()
    await flush()
    const nameField = nodes(dialog).find(node => node.tag === 'el-form-item' && node.label === '名称')
    assert.match(textOf(nameField), /模型名称长度为 2 到 40 个字符/)
    assert.equal(runtime.updates.length, 0)

    let finishSave
    const save = runtime.save
    runtime.save = async (...args) => {
      await save(...args)
      await new Promise(resolve => { finishSave = resolve })
    }
    nodes(dialog).find(node => node['aria-label'] === '模型名称')['onUpdate:modelValue'](` ${'🛰'.repeat(40)} `)
    button(root, '保存').onClick()
    button(root, '保存').onClick()
    await flush()
    assert.equal(button(root, '正在保存…').loading, true)
    assert.deepEqual(runtime.updates, [{ id: 15, payload: {
      model_name: '🛰'.repeat(40), description: '🌏'.repeat(200), tags: ['🛰'.repeat(40)],
    } }])
    finishSave()
    await flush()
    assert.equal(nodes(root).some(node => node.tag === 'el-dialog'), false)
  } finally { app.unmount() }
})

test('切换类型和搜索会请求服务端筛选，并将分页重置为第一页', async () => {
  const { app, root } = await mount()
  try {
    nodes(root).find(node => node.tag === 'el-pagination').onCurrentChange(3)
    await flush()
    const filter = nodes(root).find(node => node.tag === 'el-select')
    filter['onUpdate:modelValue']('change-detection')
    await flush()
    assert.deepEqual(runtime.queries.at(-1), { page: 1, pageSize: 10, keyword: '', modelType: 'change-detection' })
    assert.ok(!textOf(root).includes('土地 A'))
    assert.ok(textOf(root).includes('变化 B'))
    filter['onUpdate:modelValue']('')
    await flush()
    const search = nodes(root).find(node => node.tag === 'el-input')
    search['onUpdate:modelValue']('土地')
    button(root, '搜索').onClick()
    await flush()
    assert.deepEqual(runtime.queries.at(-1), { page: 1, pageSize: 10, keyword: '土地' })
    assert.ok(textOf(root).includes('土地 A'))
    assert.ok(!textOf(root).includes('变化 B'))
  } finally { app.unmount() }
})

test('模型名称搜索保留超长原文，修正到 255 个字符后查询，清空后恢复全部记录', async () => {
  const { app, root } = await mount()
  try {
    const search = nodes(root).find(node => node['aria-label'] === '搜索模型名称')
    assert.match(textOf(root), /搜索模型名称，最多 255 个字符/)
    const oversize = '🛰'.repeat(256)
    search['onUpdate:modelValue'](oversize)
    await flush()
    button(root, '搜索').onClick()
    search.onKeyup({ key: 'Enter' })
    await flush()
    assert.equal(search.modelValue, oversize)
    assert.match(textOf(root), /请将搜索词缩短到 255 个字符以内/)
    assert.equal(runtime.queries.length, 1)
    assert.match(textOf(root), /土地 A/)
    const limit = '🛰'.repeat(255)
    search['onUpdate:modelValue'](` ${limit} `)
    await flush()
    button(root, '搜索').onClick()
    button(root, '搜索').onClick()
    await flush()
    assert.equal(runtime.queries.length, 2)
    assert.equal(runtime.queries.at(-1).keyword, limit)
    assert.doesNotMatch(textOf(root), /请将搜索词缩短/)
    search['onUpdate:modelValue']('')
    search.onClear()
    await flush()
    assert.equal(runtime.queries.at(-1).keyword, '')
    assert.match(textOf(root), /土地 A/)
  } finally { app.unmount() }
})

test('保存失败保留表单并恢复按钮，可以修改后再次保存', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '编辑').onClick()
    await flush()
    runtime.save = async () => { throw new Error('权限已被撤销') }
    button(root, '保存').onClick()
    await flush()
    assert.ok(textOf(root).includes('权限已被撤销'))
    assert.equal(button(root, '保存').disabled, false)
    assert.equal(button(root, '保存').loading, false)
    assert.equal(runtime.queries.length, 1)
    runtime.save = async () => {}
    button(root, '保存').onClick()
    await flush()
    assert.equal(nodes(root).some(node => node.tag === 'el-dialog'), false)
    assert.equal(runtime.queries.length, 2)
  } finally { app.unmount() }
})

test('服务端标签错误显示在标签处，取消再打开时恢复该记录的原资料', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '编辑').onClick()
    await flush()
    const input = label => nodes(root).find(node => node['aria-label'] === label)
    input('模型名称')['onUpdate:modelValue']('待保存名称')
    input('模型描述')['onUpdate:modelValue']('待保存描述')
    runtime.save = async () => {
      throw new AxiosError('Bad response', 'ERR_BAD_RESPONSE', { method: 'put' }, undefined, {
        status: 200,
        data: { code: 422, message: '请调整标签内容', data: { error_code: 'INVALID_FIELD', field: 'tags.0' } },
      })
    }
    button(root, '保存').onClick()
    await flush()
    const tags = nodes(root).find(node => node.tag === 'el-form-item' && node.label === '标签')
    assert.match(textOf(tags), /请调整标签内容/)
    assert.equal(input('模型名称').modelValue, '待保存名称')
    assert.equal(input('模型描述').modelValue, '待保存描述')
    assert.equal(button(root, '保存').disabled, false)
    button(root, '取消').onClick()
    await flush()
    button(root, '编辑').onClick()
    await flush()
    assert.equal(input('模型名称').modelValue, '土地 A')
    assert.equal(input('模型描述').modelValue, '土地分类')
    assert.doesNotMatch(textOf(root), /请调整标签内容/)
  } finally { app.unmount() }
})

test('离开模型仓库会关闭弹窗，返回时等已提交的保存刷新后再编辑', async () => {
  const { app, root, showCatalog } = await mount(true)
  try {
    const findName = () => nodes(root).find(node => node['aria-label'] === '模型名称')
    const deferredSave = Promise.withResolvers()
    const deferredList = Promise.withResolvers()
    let savedName = '土地 A'
    const save = runtime.save
    const list = runtime.list
    runtime.save = async (id, metadata) => {
      await save(id, metadata)
      await deferredSave.promise
      savedName = metadata.model_name
    }
    runtime.list = async params => {
      const result = await list(params)
      await deferredList.promise
      return { ...result, items: result.items.map(row => row.id === 15 ? { ...row, model_name: savedName } : row) }
    }

    button(root, '编辑').onClick()
    await flush()
    findName()['onUpdate:modelValue']('离开前提交的名称')
    button(root, '保存').onClick()
    await flush()
    assert.equal(runtime.updates.length, 1)

    showCatalog.value = false
    await flush()
    assert.equal(textOf(root), '其他页面')
    showCatalog.value = true
    await flush()
    assert.equal(findName(), undefined)
    assert.equal(runtime.queries.length, 1)
    assert.equal(button(root, '编辑').disabled, true)

    showCatalog.value = false
    await flush()
    deferredSave.resolve()
    await flush()
    assert.equal(runtime.queries.length, 2)
    assert.equal(textOf(root), '其他页面')

    showCatalog.value = true
    await flush()
    assert.equal(button(root, '编辑').disabled, true)
    deferredList.resolve()
    await flush()
    assert.match(textOf(root), /离开前提交的名称/)
    assert.equal(runtime.queries.length, 2)
    button(root, '编辑').onClick()
    await flush()
    assert.equal(findName().modelValue, '离开前提交的名称')

    findName()['onUpdate:modelValue']('没有保存的内容')
    showCatalog.value = false
    await flush()
    assert.equal(textOf(root), '其他页面')
    showCatalog.value = true
    await flush()
    assert.equal(findName(), undefined)
    assert.equal(runtime.queries.length, 2)
    assert.equal(runtime.updates.length, 1)
  } finally { app.unmount() }
})

test('切换账号后旧保存回包不会关闭新弹窗、提示成功或刷新目录', async () => {
  const { app, root, users } = await mount(true)
  try {
    button(root, '编辑').onClick()
    await flush()
    const oldSave = Promise.withResolvers()
    runtime.save = () => oldSave.promise
    button(root, '保存').onClick()
    await flush()
    assert.equal(button(root, '正在保存…').loading, true)
    users.startSession({ token: 'other', userInfo: { id: 2, username: '另一个管理员' } }, users.sessionVersion)
    await flush()
    nodes(root).filter(node => node.tag === 'el-button' && textOf(node).trim() === '编辑')[1].onClick()
    await flush()
    const name = nodes(root).find(node => node['aria-label'] === '模型名称')
    name['onUpdate:modelValue']('新账号的未保存名称')
    await flush()
    const beforeReply = runtime.queries.length
    oldSave.resolve()
    await flush()
    assert.equal(name.modelValue, '新账号的未保存名称')
    assert.ok(nodes(root).some(node => node.tag === 'el-dialog'))
    assert.deepEqual(runtime.messages, [])
    assert.equal(runtime.queries.length, beforeReply)
  } finally { app.unmount() }
})

test('筛选失败不保留旧目录，重试成功后恢复展示', async () => {
  const { app, root } = await mount(true)
  try {
    const list = runtime.list
    runtime.list = async () => { throw new Error('目录查询失败') }
    button(root, '搜索').onClick()
    await flush()
    assert.ok(textOf(root).includes('目录查询失败'))
    assert.ok(!textOf(root).includes('土地 A'))
    assert.equal(nodes(root).some(node => node.loading === true), false)
    runtime.list = list
    button(root, '重试').onClick()
    await flush()
    assert.ok(textOf(root).includes('土地 A'))
  } finally { app.unmount() }
})
