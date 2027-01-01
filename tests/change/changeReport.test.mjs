import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import { createTestServer } from '../support/vite.mjs'

const server = await createTestServer()
const { usePdfReport } = await server.ssrLoadModule('/src/composables/report/usePdfReport.ts')
test.after(async () => { await server.close() })

const ha = { source: 'classification_change', result_id: '150', unit: 'ha' }
const m2 = { ...ha, unit: 'm2' }
const running = {
  ...ha, id: 42, task_id: 182, status: 'running', phase: 'PREPARING_IMAGES', progress: 45,
  expires_at: null, generated_at: null, size_bytes: null, reason: null, material_changes: [],
  operation: 'initial', base_export_id: null, snapshot_revision: 'original', materials_revision: null,
  can_rebuild: false,
}
const expired = { ...running, status: 'expired', phase: 'EXPIRED', progress: 100 }
const ready = {
  ...running, status: 'ready', phase: 'READY', progress: 100, size_bytes: 400,
  expires_at: new Date(Date.now() + 86_400_000).toISOString(), generated_at: new Date().toISOString(),
}

test('打开报告和切换单位只查询，明确导出后才受理，重新打开复用已有报告', async t => {
  const calls = []
  let saved = null
  const report = usePdfReport({
    list: async query => { calls.push(['find', query.unit]); return query.unit === 'ha' && saved !== null ? [saved] : [] },
    submit: async query => { calls.push(['submit', query.unit]); saved = running; return running },
  })
  t.after(report.close)
  await report.open(ha)
  await report.open(m2)
  await report.open(ha)
  assert.deepEqual(calls, [['find', 'ha'], ['find', 'm2'], ['find', 'ha']])

  await report.submit()
  assert.equal(report.item.value.progress, 45)
  report.close()
  await report.open(ha)
  assert.equal(report.item.value.id, 42)
  assert.deepEqual(calls.slice(3), [['submit', 'ha'], ['find', 'ha']])
})

test('打开旧消息只跟随原报告的明确重试，更新版可单独选择', async t => {
  const reads = []
  const retried = { ...ready, id: 45, task_id: 185, operation: 'reexport', base_export_id: 42 }
  const updated = { ...ready, id: 46, task_id: 186, operation: 'update', base_export_id: 42 }
  const report = usePdfReport({
    get: async id => { reads.push(['report', id]); return expired },
    list: async query => { reads.push(['versions', query.unit]); return [updated, retried, expired] },
    submit: async () => assert.fail('打开消息不能重新导出'),
  })
  t.after(report.close)
  await report.open(ha, 42)
  assert.deepEqual(reads, [['report', 42], ['versions', 'ha']])
  assert.equal(report.item.value.id, 45)
  assert.equal(report.canRead.value, true)
  report.select(46)
  assert.equal(report.item.value.id, 46)
  await report.refresh()
  assert.equal(report.item.value.id, 46)
})

test('报告过期时关闭已有预览，手动重新导出使用原报告编号', async t => {
  let result = ready
  const submissions = []
  const report = usePdfReport({
    list: async () => [result],
    submit: async query => { submissions.push(query); return { ...running, id: 45, task_id: 185 } },
    preview: async () => new Blob(['report'], { type: 'application/pdf' }),
  })
  t.after(report.close)
  await report.open(ha)
  await report.read('preview')
  const url = report.previewUrl.value
  assert.equal(await (await fetch(url)).text(), 'report')

  result = expired
  await report.refresh()
  assert.equal(report.canRead.value, false)
  assert.equal(report.previewUrl.value, null)
  await assert.rejects(fetch(url))
  assert.deepEqual(submissions, [])
  await report.submit()
  assert.deepEqual(submissions, [{ ...ha, retry_export_id: 42 }])
})

test('导出回执丢失后先查询确认，已受理进度可恢复', async t => {
  let submissions = 0
  const report = usePdfReport({
    list: async () => submissions === 0 ? [] : [running],
    submit: async () => {
      submissions += 1
      throw new AxiosError('Request timeout', AxiosError.ECONNABORTED)
    },
  })
  t.after(report.close)
  await report.open(ha)
  await report.submit()
  assert.match(report.error.value, /无法确认 PDF 导出是否受理.*重新查询/)
  assert.equal(report.canSubmit.value, false)
  await report.refresh()
  assert.equal(report.item.value.id, 42)
  assert.equal(report.error.value, null)
  assert.equal(submissions, 1)
})

test('重建回执丢失后重新查询，打开同一重建版最新的成功尝试', async t => {
  const original = { ...ready, status: 'unavailable', phase: 'UNAVAILABLE', can_rebuild: true }
  const failed = {
    ...running, id: 43, task_id: 183, operation: 'rebuild', base_export_id: 42, status: 'failed', phase: 'FAILED',
  }
  const recovered = { ...ready, id: 44, task_id: 184, operation: 'retry', base_export_id: 43 }
  const updated = {
    ...ready, id: 45, task_id: 185, operation: 'update', base_export_id: 42, snapshot_revision: 'updated',
  }
  const report = usePdfReport({
    list: async () => [updated, recovered, failed, original],
    submit: async () => { throw new AxiosError('Request timeout', AxiosError.ECONNABORTED) },
  })
  t.after(report.close)
  await report.open(ha)
  report.select(42)
  await report.submit({ operation: 'rebuild', base_export_id: 42 })
  assert.match(report.error.value, /无法确认.*重新查询/)
  await report.refresh()
  assert.equal(report.item.value.id, 44)
  assert.equal(report.canRead.value, true)
})

test('更新回执丢失时保留原版预览，重新查询按确认资料找回已复用的版本', async t => {
  const original = { ...ready, materials_revision: 'confirmed' }
  const reused = {
    ...ready, id: 45, task_id: 185, operation: 'rebuild', base_export_id: 44, snapshot_revision: 'confirmed',
  }
  const different = { ...ready, id: 46, task_id: 186, operation: 'update', snapshot_revision: 'later' }
  const calls = []
  const report = usePdfReport({
    list: async () => calls.length === 0 ? [original] : [different, reused, original],
    submit: async request => {
      calls.push(request)
      throw new AxiosError('Request timeout', AxiosError.ECONNABORTED)
    },
    preview: async id => new Blob([String(id)], { type: 'application/pdf' }),
  })
  t.after(report.close)
  await report.open(ha)
  const change = { operation: 'update', base_export_id: 42, materials_revision: 'confirmed' }
  await report.submit(change)
  assert.equal(report.canUpdate.value, false)
  await report.read('preview')
  assert.equal(await (await fetch(report.previewUrl.value)).text(), '42')
  assert.match(report.error.value, /无法确认.*重新查询/)
  await report.refresh()
  assert.equal(report.item.value.id, 45)
  assert.equal(report.previewUrl.value, null)
  assert.equal(report.error.value, null)
  assert.deepEqual(calls, [{ ...ha, ...change }])
})

test('更新回执丢失后找回最新更新尝试，跳过同资料的在途重建重试', async t => {
  const previous = {
    ...ready, id: 41, task_id: 181, snapshot_revision: 'confirmed', status: 'unavailable', phase: 'UNAVAILABLE', can_rebuild: true,
  }
  const base = { ...ready, operation: 'update', base_export_id: 41, materials_revision: 'confirmed' }
  const update = {
    ...running, id: 43, task_id: 183, operation: 'update', base_export_id: 42, snapshot_revision: 'confirmed',
    status: 'failed', phase: 'FAILED',
  }
  const latestUpdate = { ...update, id: 44, task_id: 184, operation: 'retry', base_export_id: 43 }
  const rebuild = { ...update, id: 45, task_id: 185, operation: 'rebuild', base_export_id: 41 }
  const rebuilding = { ...rebuild, id: 46, task_id: 186, operation: 'retry', base_export_id: 45, status: 'running' }
  const report = usePdfReport({
    list: async () => [rebuilding, rebuild, latestUpdate, update, base, previous],
    submit: async () => { throw new AxiosError('Request timeout', AxiosError.ECONNABORTED) },
  })
  t.after(report.close)
  await report.open(ha)
  report.select(42)
  await report.submit({ operation: 'update', base_export_id: 42, materials_revision: 'confirmed' })
  assert.match(report.error.value, /无法确认.*重新查询/)
  await report.refresh()
  assert.equal(report.item.value.id, 44)
  assert.equal(report.canSubmit.value, true)
})

test('文件授权失败后重新查询当前状态，删除的报告不能再预览或下载', async t => {
  let removed = false
  const missing = () => new AxiosError('deleted', undefined, undefined, undefined, {
    status: 404, data: { code: 404, message: '报告已删除。' },
  })
  const report = usePdfReport({
    get: async () => { if (removed) throw missing(); return ready },
    list: async () => { if (removed) throw missing(); return [ready] },
    download: async () => { removed = true; throw missing() },
  })
  t.after(report.close)
  await report.open(ha, 42)
  await report.read('download')
  assert.equal(report.item.value, null)
  assert.equal(report.canRead.value, false)
  assert.equal(report.canSubmit.value, false)
  assert.match(report.error.value, /报告已删除/)
})

test('分类报告查询明确列出两期资料缺项，保留重新生成转移图的指引', async t => {
  let data = {
    code: 409, message: '报告所需资料不全，请关闭预览核对原检测结果',
    data: { error_code: 'REPORT_ITEMS_MISSING', missing_items: [
      { period: 'before', resource: 'area' }, { period: 'after', resource: 'original' },
      { period: 'before', resource: 'mask' },
    ] },
  }
  const report = usePdfReport({
    list: async () => { throw new AxiosError('not ready', undefined, undefined, undefined, { status: 409, data }) },
  })
  t.after(report.close)
  await report.open(ha)
  assert.match(report.error.value, /核对变化前面积统计、变化后原图/)
  assert.match(report.error.value, /变化前分类图或有效区域文件暂不可用，请联系开发人员/)
  assert.doesNotMatch(report.error.value, /关闭预览/)
  assert.equal(report.canSubmit.value, false)

  data = {
    code: 409, message: '请先重新生成变化转移图，再生成完整报告。',
    data: { error_code: 'CHANGE_MAPPING_MISSING', missing_items: [{ resource: 'transition_artifact' }] },
  }
  await report.refresh()
  assert.equal(report.error.value, '请先重新生成变化转移图，再生成完整报告。')
})

test('二值报告受理时发现变化图损坏，保留具体原因和重新检查的指引', async t => {
  const binary = { ...ha, source: 'binary_change', result_id: '00000000000000000000000000000150' }
  const report = usePdfReport({
    list: async () => [],
    submit: async () => {
      throw new AxiosError('not ready', undefined, undefined, undefined, {
        status: 409,
        data: { code: 409, message: '二值检测结果文件已损坏。', data: {
          error_code: 'ARTIFACT_UNAVAILABLE', raster_status: 'corrupt',
          missing_items: [{ resource: 'raster' }],
        } },
      })
    },
  })
  t.after(report.close)
  await report.open(binary)
  await report.submit()
  assert.equal(report.error.value, '二值检测结果文件已损坏。请到检测结果点“重新检查”。')
})
