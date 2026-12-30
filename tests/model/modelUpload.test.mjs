import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import { mount, runtime, catalogRows, managedVersion, nodes, textOf, flush, button } from '../support/modelCatalogPage.mjs'

function mockNavigator(context, navigator) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navigator })
  context.after(() => {
    if (original === undefined) delete globalThis.navigator
    else Object.defineProperty(globalThis, 'navigator', original)
  })
}

test('回执丢失后按原提交编号找回追加版本，无需重复上传或按名称搜索', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '追加版本').onClick()
    await flush()
    nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件').onChange({
      target: { files: [new File(['zip'], 'model.zip')] },
    })
    let submissionId
    let attempts = 0
    runtime.upload = async (_url, payload) => {
      attempts++
      submissionId = payload.get('submission_id')
      throw new AxiosError('Network Error', 'ERR_NETWORK')
    }
    runtime.receipt = async url => {
      assert.equal(url, `/models/uploads/${submissionId}`)
      return { submission_id: submissionId, model_id: 15, version_id: 21, version: 'v3', status: 'BUILDING' }
    }
    button(root, '开始上传').onClick()
    await flush()
    assert.match(submissionId, /^[\da-f-]{36}$/)
    assert.match(textOf(root), /已收到版本 v3/)
    assert.equal(attempts, 1)
    assert.equal(runtime.queries.some(params => Boolean(params.keyword)), false)
  } finally { app.unmount() }
})

function missingReceipt() {
  return new AxiosError('未找到受理记录', 'ERR_BAD_REQUEST', undefined, undefined, {
    status: 404, data: { code: 404, message: '未找到受理记录', data: { error_code: 'MODEL_UPLOAD_SUBMISSION_NOT_FOUND' } },
  })
}

test('传输百分比到达 100% 才转入等待确认，回执不明只能先核对原编号', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '追加版本').onClick()
    await flush()
    nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件').onChange({
      target: { files: [new File(['zip'], 'model.zip')] },
    })
    let options
    let failUpload
    let submissionId
    runtime.upload = (_url, body, config) => {
      submissionId = body.get('submission_id')
      options = config
      return new Promise((_, reject) => { failUpload = reject })
    }
    runtime.receipt = async () => { throw missingReceipt() }
    button(root, '开始上传').onClick()
    await flush()
    options.onUploadProgress({ loaded: 99_999_999, total: 100_000_000 })
    await flush()
    assert.equal(nodes(root).find(node => node.tag === 'el-progress').percentage, 99)
    assert.ok(nodes(root).some(node => node.title === '99,999,999 B / 100,000,000 B'))
    assert.ok(button(root, '取消传输'))
    options.onUploadProgress({ loaded: 100_000_000, total: 100_000_000 })
    await flush()
    assert.equal(nodes(root).find(node => node.tag === 'el-progress').percentage, 100)
    assert.match(textOf(root), /文件已传完，正在等待服务器确认/)
    assert.match(textOf(root), /已传 100 MB.*\/ 100 MB/s)
    assert.equal(button(root, '取消传输'), undefined)
    failUpload(new AxiosError('Network Error', 'ERR_NETWORK'))
    await flush()
    assert.match(textOf(root), /暂未查到受理记录/)
    assert.equal(button(root, '重试上传'), undefined)
    assert.equal(button(root, '用原编号重试上传'), undefined)
    assert.ok(button(root, '查看受理结果'))
    runtime.resolveReceipt = async url => {
      assert.equal(url, `/models/uploads/${submissionId}/resolve`)
      return { submission_id: submissionId, status: 'NOT_ACCEPTED' }
    }
    button(root, '核实并结束待确认').onClick()
    await flush()
    assert.match(textOf(root), /平台确认本次上传未受理/)
    assert.ok(button(root, '重试上传'))
  } finally { app.unmount() }
})

test('上传弹窗和版本状态都显示同一版本的实际步骤、耗时和等待原因', async () => {
  const { app, root } = await mount(true)
  try {
    const base = catalogRows[0].version
    runtime.versions = async () => ({ production_version_id: base.id, items: [
      managedVersion(base, 'CURRENT', ['offline']),
      {
        ...managedVersion({ ...base, id: 21, version: 'v2', status: 'VALIDATING' }, 'INACTIVE', [], 'PENDING'),
        validation_progress: {
          phase: 'WAITING_GPU', state: 'WAITING', attempt_id: 101, updated_at: '2026-12-30T03:30:35Z',
          steps: [
            { phase: 'PREPARING', state: 'COMPLETED', started_at: '2026-12-30T03:30:00Z', finished_at: '2026-12-30T03:30:35Z', elapsed_seconds: 35 },
            { phase: 'WAITING_GPU', state: 'WAITING', started_at: '2026-12-30T03:30:35Z', finished_at: null, elapsed_seconds: 2 },
          ],
          waiting: { code: 'GPU_BUSY', message: '符合要求的 GPU 正被其他任务占用。资源空闲后会自动继续。', auto_continue: true },
          failure: null,
        },
      },
    ] })
    button(root, '追加版本').onClick()
    await flush()
    nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件').onChange({
      target: { files: [new File(['zip'], 'model.zip')] },
    })
    button(root, '开始上传').onClick()
    await flush()
    const readSteps = () => {
      const timeline = nodes(root).find(node => node.tag === 'el-steps')
      assert.equal(timeline.direction, 'vertical')
      assert.match(textOf(timeline), /准备运行环境.*35 秒.*正在等待显卡资源.*GPU 正被其他任务占用/)
    }
    readSteps()
    button(root, '查看版本状态').onClick()
    await flush()
    readSteps()
    assert.match(textOf(root), /版本 v2/)
  } finally { app.unmount() }
})

test('受理后的验证失败可以重验同一版本，通过后仍由管理员确认启用', async () => {
  const { app, root } = await mount(true)
  try {
    const base = { ...catalogRows[0].version, id: 21, version: 'v2' }
    let retried = false
    let current = false
    const writes = []
    runtime.versions = async () => ({
      production_version_id: current ? base.id : null,
      items: [retried
        ? { ...managedVersion(base, current ? 'CURRENT' : 'INACTIVE', current ? ['offline'] : ['set_current']), validation_progress: null }
        : {
          ...managedVersion({ ...base, status: 'VALIDATION_FAILED' }, 'INACTIVE', ['retry_validation'], 'FAILED'),
          validation_progress: {
            phase: 'CHECKING_OUTPUT', state: 'FAILED', attempt_id: 1, updated_at: null, steps: [], waiting: null,
            failure: { code: 'OUTPUT_INVALID', message: '输出影像不符合要求。', next_action: '排查原因后可用原模型包重新验证。' },
          },
        }],
    })
    runtime.retry = async url => {
      writes.push(url)
      retried = true
      return { status: 'UPLOADING' }
    }
    runtime.manage = async url => {
      writes.push(url)
      current = true
      return { production_version_id: base.id }
    }
    button(root, '追加版本').onClick()
    await flush()
    nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件').onChange({
      target: { files: [new File(['zip'], 'model.zip')] },
    })
    button(root, '开始上传').onClick()
    await flush()
    assert.match(textOf(root), /检查输出结果失败.*输出影像不符合要求.*排查原因后可用原模型包重新验证/)
    button(root, '重新验证').onClick()
    await flush()
    assert.match(textOf(root), /通过运行验证.*尚未启用/)
    assert.deepEqual(writes, ['/models/15/versions/21/retry'])
    assert.equal(runtime.uploads.length, 1)
    button(root, '设为当前版本').onClick()
    await flush()
    assert.equal(runtime.confirmations[0][1], '设为当前版本')
    assert.deepEqual(writes, ['/models/15/versions/21/retry', '/models/15/versions/21/production'])
    assert.match(textOf(root), /这是当前版本，暂时无法接收新任务/)
  } finally { app.unmount() }
})

test('按原回执找回已停用版本时，上传和版本弹窗文案一致', async () => {
  const { app, root } = await mount(true)
  try {
    runtime.versions = async () => ({
      production_version_id: null,
      items: [managedVersion({ ...catalogRows[0].version, id: 21, version: 'v2', status: 'OFFLINE' }, 'OFFLINE', ['restore'])],
    })
    button(root, '追加版本').onClick()
    await flush()
    nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件').onChange({
      target: { files: [new File(['zip'], 'model.zip')] },
    })
    button(root, '开始上传').onClick()
    await flush()
    const description = /此版本已停用。需要再次使用时，可在版本状态点“恢复为当前版本”。/
    assert.match(textOf(root), description)
    assert.doesNotMatch(textOf(root), /此版本尚未启用/)
    button(root, '查看版本状态').onClick()
    await flush()
    assert.match(textOf(root), description)
  } finally { app.unmount() }
})

for (const accepted of [false, true]) {
  test(`上传未满时取消，原子核实${accepted ? '已受理则保留版本' : '未受理则恢复原表单'}`, async () => {
    const { app, root } = await mount(true)
    try {
      button(root, '上传模型').onClick()
      await flush()
      const name = nodes(root).find(node => node['aria-label'] === '模型名称')
      const file = nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件')
      name['onUpdate:modelValue']('地物模型')
      file.onChange({ target: { files: [new File(['zip'], 'model.zip')] } })
      let submissionId
      let uploadSignal
      const lookups = []
      runtime.upload = (_url, body, config) => {
        submissionId = body.get('submission_id')
        uploadSignal = config.signal
        config.onUploadProgress({ loaded: 5, total: 10 })
        return new Promise((_, reject) => {
          config.signal.addEventListener('abort', () => reject(new AxiosError('canceled', 'ERR_CANCELED')), { once: true })
        })
      }
      runtime.receipt = async url => {
        lookups.push(url)
        throw missingReceipt()
      }
      runtime.resolveReceipt = async url => {
        lookups.push(url)
        return accepted
          ? { submission_id: submissionId, model_id: 17, version_id: 21, version: 'v2', status: 'UPLOADING' }
          : { submission_id: submissionId, status: 'NOT_ACCEPTED' }
      }
      button(root, '开始上传').onClick()
      await flush()
      button(root, '取消传输').onClick()
      await flush()
      assert.equal(uploadSignal.aborted, true)
      assert.deepEqual(lookups, [`/models/uploads/${submissionId}`, `/models/uploads/${submissionId}/resolve`])
      if (accepted) {
        assert.match(textOf(root), /已收到版本 v2/)
        assert.ok(button(root, '后台继续'))
      } else {
        assert.match(textOf(root), /平台确认本次上传未受理/)
        assert.equal(name.modelValue, '地物模型')
        assert.equal(file.disabled, false)
        assert.ok(button(root, '重试上传'))
      }
    } finally { app.unmount() }
  })
}

test('未传满中断后查不到回执，补交完全沿用原提交编号和所选包', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '追加版本').onClick()
    await flush()
    const input = nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件')
    input.onChange({ target: { files: [new File(['zip'], 'model.zip')] } })
    const attempts = []
    runtime.upload = async (_url, body, config) => {
      const submissionId = body.get('submission_id')
      attempts.push({ submissionId, modelId: body.get('model_id'), file: body.get('file') })
      if (attempts.length === 1) {
        config.onUploadProgress({ loaded: 5, total: 10 })
        throw new AxiosError('Network Error', 'ERR_NETWORK')
      }
      return { submission_id: submissionId, model_id: 15, version_id: 21, version: 'v2', status: 'UPLOADING' }
    }
    runtime.receipt = async () => { throw missingReceipt() }
    button(root, '开始上传').onClick()
    await flush()
    assert.equal(input.disabled, true)
    button(root, '用原编号重试上传').onClick()
    await flush()
    assert.equal(attempts.length, 2)
    assert.deepEqual(attempts[1], attempts[0])
    assert.equal(attempts[1].file, attempts[0].file)
    assert.match(textOf(root), /已收到版本 v2/)
  } finally { app.unmount() }
})

test('原编号补交被拒绝后，确认未受理仍在原表单提示具体缺件', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '追加版本').onClick()
    await flush()
    const input = nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件')
    input.onChange({ target: { files: [new File(['zip'], 'model.zip')] } })
    let submissionId
    runtime.upload = async (_url, body, config) => {
      submissionId = body.get('submission_id')
      config.onUploadProgress({ loaded: 5, total: 10 })
      throw new AxiosError('Network Error', 'ERR_NETWORK')
    }
    runtime.receipt = async () => { throw missingReceipt() }
    button(root, '开始上传').onClick()
    await flush()
    runtime.upload = async () => {
      throw new AxiosError('模型包缺少必需文件', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 422, data: { code: 422, message: '模型包缺少必需文件', data: { field: 'file', missing_items: ['environment.yml'] } },
      })
    }
    runtime.resolveReceipt = async () => ({ submission_id: submissionId, status: 'NOT_ACCEPTED' })
    button(root, '用原编号重试上传').onClick()
    await flush()
    button(root, '核实并结束待确认').onClick()
    await flush()
    assert.match(textOf(root), /模型包缺少 environment\.yml/)
    assert.equal(input['aria-invalid'], true)
    assert.equal(input.disabled, false)
  } finally { app.unmount() }
})

test('同号异包明确冲突时保留输入，旧受理记录不能成为当前文件的回执', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '追加版本').onClick()
    await flush()
    const input = nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件')
    input.onChange({ target: { files: [new File(['zip'], 'model.zip')] } })
    let submissionId
    let lookups = 0
    runtime.upload = async (_url, body) => {
      submissionId = body.get('submission_id')
      throw new AxiosError('提交编号已用于其他模型包', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 409, data: { code: 409, message: '提交编号已用于其他模型包', data: { error_code: 'MODEL_UPLOAD_SUBMISSION_CONFLICT' } },
      })
    }
    runtime.receipt = async () => {
      lookups++
      return { submission_id: submissionId, model_id: 15, version_id: 21, version: '旧版本', status: 'AVAILABLE' }
    }
    button(root, '开始上传').onClick()
    await flush()
    assert.match(textOf(root), /提交编号已用于其他模型包/)
    assert.doesNotMatch(textOf(root), /已收到版本 旧版本/)
    assert.equal(lookups, 0)
    assert.equal(input.disabled, false)
    assert.ok(button(root, '重试上传'))
  } finally { app.unmount() }
})

test('换号中止旧上传，迟到的旧回包不会在新账号显示或触发进度查询', async () => {
  const { app, root, users } = await mount(true)
  try {
    button(root, '追加版本').onClick()
    await flush()
    nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件').onChange({
      target: { files: [new File(['zip'], 'model.zip')] },
    })
    let resolveUpload
    let uploadSignal
    let lookups = 0
    runtime.upload = (_url, body, config) => {
      uploadSignal = config.signal
      return new Promise(resolve => {
        resolveUpload = () => resolve({
          submission_id: body.get('submission_id'), model_id: 15, version_id: 21, version: '隔离版本', status: 'UPLOADING',
        })
      })
    }
    runtime.versions = async () => { lookups++; return { production_version_id: null, items: [] } }
    button(root, '开始上传').onClick()
    await flush()
    users.sessionVersion++
    await flush()
    assert.equal(uploadSignal.aborted, true)
    resolveUpload()
    await flush()
    assert.doesNotMatch(textOf(root), /隔离版本|已收到版本/)
    assert.equal(lookups, 0)
    assert.ok(button(root, '上传模型'))
  } finally { app.unmount() }
})

test('模型包缺件时提示补齐哪个文件，保留目录填写并允许更换文件', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '上传模型').onClick()
    await flush()
    const name = () => nodes(root).find(node => node['aria-label'] === '模型名称')
    name()['onUpdate:modelValue']('分类模型')
    const file = () => nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件')
    file().onChange({ target: { files: [new File(['first'], 'model.zip')] } })
    const upload = runtime.upload
    runtime.upload = async () => {
      throw new AxiosError('Request failed with status code 422', 'ERR_BAD_REQUEST', undefined, undefined, {
        status: 422,
        data: { code: 422, message: '模型包缺少必需文件', data: { field: 'file', missing_items: ['environment.yml'] } },
      })
    }
    button(root, '开始上传').onClick()
    await flush()
    const alerts = nodes(root).filter(node => node.role === 'alert')
    assert.equal(alerts.length, 1)
    assert.match(textOf(alerts[0]), /模型包缺少 environment\.yml。已填信息仍保留，请按路径补齐后重新打包上传。manifest\.yml 和 environment\.yml 须放在 ZIP 最外层。/)
    assert.equal(name().modelValue, '分类模型')
    assert.deepEqual(runtime.messages, [])

    runtime.upload = upload
    file().onChange({ target: { files: [new File(['fixed'], 'fixed.zip')] } })
    await flush()
    button(root, '开始上传').onClick()
    await flush()
    assert.equal(runtime.uploads[0].payload.get('model_name'), '分类模型')
    assert.equal(runtime.uploads[0].payload.get('file').name, 'fixed.zip')
  } finally { app.unmount() }
})

for (const [name, respond] of [
  ['成功回包缺少版本号', async submissionId => (
    { submission_id: submissionId, model_id: 15, version_id: 21, status: 'UPLOADING' }
  )],
  ['回包返回其他模型版本', async submissionId => (
    { submission_id: submissionId, model_id: 16, version_id: 21, version: 'v2', status: 'UPLOADING' }
  )],
  ['已确认的内部错误', async () => {
    throw new AxiosError('Request failed with status code 500', 'ERR_BAD_RESPONSE', undefined, undefined, {
      status: 500, data: { code: 500, message: '系统出现故障，请联系开发人员', data: { error_code: 'INTERNAL_ERROR' } },
    })
  }],
  ['上传时断网', async () => { throw new AxiosError('Network Error', 'ERR_NETWORK') }],
]) {
  test(`模型上传结果待确认时按编号核对，保留有效输入（${name}）`, async () => {
    const { app, root } = await mount(true)
    try {
      button(root, '追加版本').onClick()
      await flush()
      const file = nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件')
      file.onChange({ target: { files: [new File(['zip'], 'model.zip')] } })
      let attempts = 0
      let submissionId
      const lookups = []
      runtime.upload = async (_url, body) => {
        attempts++
        submissionId = body.get('submission_id')
        return respond(submissionId)
      }
      runtime.receipt = async url => {
        lookups.push(url)
        throw missingReceipt()
      }
      button(root, '开始上传').onClick()
      await flush()
      assert.match(textOf(root), /暂未查到受理记录.*已填信息和模型包仍保留/)
      assert.equal(button(root, '重试上传'), undefined)
      assert.equal(file.disabled, true)
      button(root, '查看受理结果').onClick()
      await flush()
      assert.deepEqual(lookups, Array(2).fill(`/models/uploads/${submissionId}`))
      assert.equal(attempts, 1)
      runtime.resolveReceipt = async () => ({ submission_id: submissionId, status: 'NOT_ACCEPTED' })
      button(root, '核实并结束待确认').onClick()
      await flush()
      assert.equal(file.disabled, false)
      assert.ok(button(root, '重试上传'))
    } finally { app.unmount() }
  })
}

test('管理员上传新模型包，提交文件与目录信息并在完成后刷新目录', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '上传模型').onClick()
    await flush()
    nodes(root).find(node => node['aria-label'] === '模型名称')['onUpdate:modelValue']('上传模型 C')
    const file = new File(['zip'], 'model.zip', { type: 'application/zip' })
    nodes(root).find(node => node.tag === 'input' && node.type === 'file').onChange({ target: { files: [file] } })
    button(root, '开始上传').onClick()
    await flush()
    assert.equal(runtime.uploads.length, 1)
    const { url, payload, config } = runtime.uploads[0]
    assert.equal(url, '/models/upload')
    assert.equal(payload.get('model_name'), '上传模型 C')
    assert.equal(payload.get('file').name, 'model.zip')
    assert.equal(payload.has('model_id'), false)
    assert.match(payload.get('submission_id'), /^[\da-f-]{36}$/)
    assert.equal(config.timeout, 600_000)
    assert.equal(runtime.queries.length, 2)
    assert.ok(textOf(root).includes('已收到版本 v2'))
    assert.match(textOf(root), /上传模型 C.*已收到版本 v2/)
    assert.match(textOf(root), /可以关闭窗口.*验证结果将通过铃铛通知/)
    assert.equal(nodes(root).some(node => node.loading === true), false)
  } finally { app.unmount() }
})

test('两种上传入口的打包说明默认收起、可互斥展开，已选文件仍可上传', async () => {
  for (const entry of ['上传模型', '追加版本']) {
    const { app, root } = await mount(true)
    try {
      button(root, entry).onClick()
      await flush()
      if (entry === '上传模型') {
        nodes(root).find(node => node['aria-label'] === '模型名称')['onUpdate:modelValue']('模型 C')
      }
      const file = new File(['zip'], 'model.zip', { type: 'application/zip' })
      nodes(root).find(node => node['aria-label'] === '模型 ZIP 文件').onChange({ target: { files: [file] } })

      const guide = button(root, '打包说明')
      assert.ok(guide)
      assert.equal(guide['aria-expanded'], false)
      guide.onClick()
      await flush()
      assert.equal(guide['aria-expanded'], true)
      const agent = button(root, '使用 Agent 打包')
      const manual = button(root, '手工打包')
      assert.ok(agent && manual)
      assert.equal(agent['aria-expanded'], false)
      assert.equal(manual['aria-expanded'], false)
      assert.equal(button(root, '复制提示词'), undefined)
      assert.ok(!textOf(root).includes('第一步：新建一个打包文件夹'))

      agent.onClick()
      await flush()
      assert.equal(agent['aria-expanded'], true)
      assert.equal(manual['aria-expanded'], false)
      assert.ok(button(root, '复制提示词'))
      manual.onClick()
      await flush()
      assert.equal(agent['aria-expanded'], false)
      assert.equal(manual['aria-expanded'], true)
      assert.equal(button(root, '复制提示词'), undefined)
      assert.ok(textOf(root).includes('第一步：新建一个打包文件夹'))
      agent.onClick()
      await flush()
      assert.equal(agent['aria-expanded'], true)
      assert.equal(manual['aria-expanded'], false)
      agent.onClick()
      await flush()
      assert.equal(agent['aria-expanded'], false)
      assert.equal(manual['aria-expanded'], false)

      guide.onClick()
      await flush()
      assert.equal(guide['aria-expanded'], false)
      assert.ok(!textOf(root).includes('手工打包'))

      button(root, '开始上传').onClick()
      await flush()
      assert.equal(runtime.uploads[0].payload.get('file').name, 'model.zip')
    } finally { app.unmount() }
  }
})

test('两种上传入口都把显示的完整 Agent 提示词复制到剪贴板', async context => {
  const clipboard = []
  mockNavigator(context, { clipboard: { async writeText(text) { clipboard.push(text) } } })
  for (const entry of ['上传模型', '追加版本']) {
    const { app, root } = await mount(true)
    try {
      button(root, entry).onClick()
      await flush()
      button(root, '打包说明').onClick()
      await flush()
      button(root, '使用 Agent 打包').onClick()
      await flush()
      const copy = button(root, '复制提示词')
      assert.ok(copy)
      const prompt = nodes(root).find(node => node['aria-label'] === 'Agent 提示词')
      assert.ok(prompt.value)
      copy.onClick()
      await flush()
      assert.equal(clipboard.at(-1), prompt.value)
      assert.ok(nodes(root).some(node => node.role === 'status' && textOf(node) === '提示词已复制'))
    } finally { app.unmount() }
  }
  assert.equal(clipboard.length, 2)
  assert.equal(clipboard[0], clipboard[1])
})

test('剪贴板不可用或拒绝写入时，提示手动复制并保留完整提示词', async context => {
  const navigator = {}
  mockNavigator(context, navigator)
  const { app, root } = await mount(true)
  try {
    button(root, '上传模型').onClick()
    await flush()
    button(root, '打包说明').onClick()
    await flush()
    button(root, '使用 Agent 打包').onClick()
    await flush()
    const prompt = nodes(root).find(node => node['aria-label'] === 'Agent 提示词').value
    for (const clipboard of [undefined, { async writeText() { throw new Error('Permission denied') } }]) {
      navigator.clipboard = clipboard
      await assert.doesNotReject(button(root, '复制提示词').onClick())
      await flush()
      assert.ok(nodes(root).some(node => node.role === 'status' && textOf(node).includes('手动复制')))
      assert.equal(nodes(root).find(node => node['aria-label'] === 'Agent 提示词').value, prompt)
    }
  } finally { app.unmount() }
})

test('手工教程的第三步和第四步之间可查看两个配置示例', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '上传模型').onClick()
    await flush()
    button(root, '打包说明').onClick()
    await flush()
    button(root, '手工打包').onClick()
    await flush()
    const tutorial = textOf(root)
    const start = tutorial.indexOf('第三步：填写模型说明和环境依赖')
    const end = tutorial.indexOf('第四步：让平台能够调用模型')
    const examples = tutorial.slice(start, end)
    assert.ok(examples.includes('单期地物识别示例'))
    assert.ok(examples.includes('双时相变化检测示例'))
  } finally { app.unmount() }
})

test('手工教程末尾可下载完整的 LCD-Net 1.1.0 示例', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '追加版本').onClick()
    await flush()
    button(root, '打包说明').onClick()
    await flush()
    assert.equal(nodes(root).some(node => node.tag === 'a' && node.download === 'lcd-net-1.1.0.zip'), false)
    button(root, '手工打包').onClick()
    await flush()
    const tutorial = nodes(root)
    const lastStep = tutorial.findIndex(node => node.tag === 'h4' && textOf(node) === '第七步：检查后上传')
    const link = tutorial.slice(lastStep + 1).find(node => node.tag === 'a' && node.download === 'lcd-net-1.1.0.zip')
    assert.ok(lastStep >= 0 && link)
    assert.equal(link.href, '/model-package-examples/lcd-net-1.1.0.zip')
  } finally { app.unmount() }
})

test('缺失文件和名称不合法时保留可操作表单，不发送上传请求', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '上传模型').onClick()
    await flush()
    button(root, '开始上传').onClick()
    await flush()
    assert.ok(textOf(root).includes('请选择模型 ZIP 文件'))
    assert.equal(button(root, '重试上传').disabled, false)
    nodes(root).find(node => node.tag === 'input' && node.type === 'file').onChange({ target: { files: [new File(['zip'], 'model.zip')] } })
    await flush()
    button(root, '开始上传').onClick()
    await flush()
    assert.ok(textOf(root).includes('模型名称长度为 2 到 40 个字符'))
    assert.equal(runtime.uploads.length, 0)
    assert.equal(button(root, '重试上传').loading, false)
  } finally { app.unmount() }
})

test('上传与编辑目录信息遵守一致的名称、描述和标签规则，修正后规范化提交', async () => {
  for (const mode of ['upload', 'edit']) {
    const { app, root } = await mount(true)
    try {
      button(root, mode === 'upload' ? '上传模型' : '编辑').onClick()
      await flush()
      const name = nodes(root).find(node => node['aria-label'] === '模型名称')
      const description = nodes(root).find(node => node['aria-label'] === '模型描述')
      const tags = nodes(root).find(node => node['aria-label'] === '模型标签')
      assert.equal(name.maxlength, undefined)
      assert.equal(description.maxlength, undefined)
      if (mode === 'upload') {
        nodes(root).find(node => node.tag === 'input' && node.type === 'file').onChange({ target: { files: [new File(['zip'], 'model.zip')] } })
      }
      for (const invalid of [
        { name: ' ', description: '', tags: '', message: '模型名称长度为 2 到 40 个字符' },
        { name: '模'.repeat(41), description: '', tags: '', message: '模型名称长度为 2 到 40 个字符' },
        { name: '模型 C', description: '描'.repeat(201), tags: '', message: '描述不超过 200 字' },
        { name: '模型 C', description: '', tags: '标'.repeat(41), message: '每个标签不超过 40 字' },
        { name: '模型 C', description: '', tags: Array.from({ length: 21 }, (_, i) => `标签${i}`).join(','), message: '最多 20 个标签' },
      ]) {
        name['onUpdate:modelValue'](invalid.name)
        description['onUpdate:modelValue'](invalid.description)
        tags['onUpdate:modelValue'](invalid.tags)
        const submit = mode === 'edit' ? button(root, '保存') : button(root, '开始上传') || button(root, '重试上传')
        submit.onClick()
        await flush()
        assert.ok(textOf(root).includes(invalid.message), `${mode}: ${invalid.message}`)
        if (mode === 'upload') {
          const field = invalid.message.includes('描述') ? description : invalid.message.includes('标签') ? tags : name
          assert.equal(field['aria-invalid'], true)
        }
        assert.equal(runtime.uploads.length + runtime.updates.length, 0)
        assert.equal(submit.disabled, false)
        assert.equal(submit.loading, false)
      }
      const legalName = '🛰'.repeat(40)
      const legalDescription = '保留描述' + '🌏'.repeat(196)
      name['onUpdate:modelValue'](`  ${legalName}  `)
      description['onUpdate:modelValue'](legalDescription)
      tags['onUpdate:modelValue'](' RGB, 生产，RGB, ,')
      button(root, mode === 'upload' ? '重试上传' : '保存').onClick()
      await flush()
      const payload = mode === 'upload' ? {
        model_name: runtime.uploads[0].payload.get('model_name'),
        description: runtime.uploads[0].payload.get('description'),
        tags: JSON.parse(runtime.uploads[0].payload.get('tags')),
      } : runtime.updates[0].payload
      assert.deepEqual(payload, { model_name: legalName, description: legalDescription, tags: ['RGB', '生产'] })
      assert.equal(runtime.queries.length, 2)
    } finally { app.unmount() }
  }
})

test('上传中禁止重复提交，服务端拒绝后恢复全部按钮和文件控件并可重试', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '上传模型').onClick()
    await flush()
    nodes(root).find(node => node['aria-label'] === '模型名称')['onUpdate:modelValue']('模型 C')
    const input = nodes(root).find(node => node.tag === 'input' && node.type === 'file')
    input.onChange({ target: { files: [new File(['zip'], 'model.zip')] } })
    let rejectUpload
    runtime.upload = () => new Promise((_, reject) => { rejectUpload = reject })
    button(root, '开始上传').onClick()
    await flush()
    assert.equal(button(root, '开始上传').disabled, true)
    assert.equal(button(root, '开始上传').loading, true)
    assert.equal(button(root, '取消').disabled, true)
    assert.equal(input.disabled, true)
    rejectUpload({ isAxiosError: true, response: { status: 409, data: { detail: '该模型版本号已存在' } } })
    await flush()
    assert.ok(textOf(root).includes('该模型版本号已存在'))
    assert.equal(button(root, '重试上传').disabled, false)
    assert.equal(button(root, '重试上传').loading, false)
    assert.equal(button(root, '取消').disabled, false)
    assert.equal(input.disabled, false)
    assert.equal(nodes(root).some(node => node.loading === true), false)
    assert.equal(runtime.queries.length, 1)
    runtime.upload = async (_url, body) => ({
      submission_id: body.get('submission_id'), model_id: 17, version_id: 21, version: 'v3', status: 'UPLOADING',
    })
    button(root, '重试上传').onClick()
    await flush()
    assert.ok(textOf(root).includes('已收到版本'))
    assert.ok(textOf(root).includes('v3'))
    assert.equal(runtime.queries.length, 2)
  } finally { app.unmount() }
})

test('上传请求遭遇权限撤销后同步目录权限，保留错误且禁止再次上传', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '上传模型').onClick()
    await flush()
    nodes(root).find(node => node['aria-label'] === '模型名称')['onUpdate:modelValue']('模型 C')
    nodes(root).find(node => node.tag === 'input' && node.type === 'file').onChange({ target: { files: [new File(['zip'], 'model.zip')] } })
    runtime.admin = false
    runtime.upload = async () => { throw { isAxiosError: true, response: { status: 403, data: { detail: '仅管理员可上传模型' } } } }
    button(root, '开始上传').onClick()
    await flush()
    assert.ok(textOf(root).includes('仅管理员可上传模型'))
    assert.equal(button(root, '上传模型') === undefined, true)
    assert.equal(button(root, '编辑') === undefined, true)
    assert.equal(button(root, '重试上传').disabled, true)
    assert.equal(button(root, '重试上传').loading, false)
    assert.equal(button(root, '取消').disabled, false)
    assert.equal(nodes(root).some(node => node.loading === true), false)
    assert.equal(runtime.queries.length, 2)
  } finally { app.unmount() }
})

test('管理员给已有逻辑模型追加版本，提交模型身份、ZIP 和提交编号，保留已有生产版本', async () => {
  const { app, root } = await mount(true)
  try {
    button(root, '追加版本').onClick()
    await flush()
    const dialog = nodes(root).find(node => node.tag === 'el-dialog')
    assert.ok(textOf(dialog).includes('为 土地 A 追加版本'))
    assert.equal(nodes(dialog).some(node => node['aria-label'] === '模型名称'), false)
    nodes(dialog).find(node => node.tag === 'input' && node.type === 'file').onChange({ target: { files: [new File(['zip'], 'next-version.zip')] } })
    button(root, '开始上传').onClick()
    await flush()
    const payload = runtime.uploads[0].payload
    assert.deepEqual([...payload.keys()], ['file', 'model_id', 'submission_id'])
    assert.equal(payload.get('model_id'), '15')
    assert.equal(payload.get('file').name, 'next-version.zip')
    assert.equal(runtime.queries.length, 2)
    assert.ok(textOf(root).includes('v1 · PyTorch'))
    assert.ok(textOf(root).includes('已收到版本 v2'))
  } finally { app.unmount() }
})
