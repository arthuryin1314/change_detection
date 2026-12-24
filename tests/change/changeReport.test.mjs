import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout } from 'node:timers/promises'
import { AxiosError } from 'axios'
import { createTestServer } from '../support/vite.mjs'

const server = await createTestServer()
const { useChangeReport } = await server.ssrLoadModule('/src/composables/report/useChangeReport.ts')
test.after(async () => { await server.close() })

function setup() {
  const calls = []
  const pending = []
  const report = useChangeReport({
    api: {
      getReport(resultId, unit, signal) {
        const promise = Promise.withResolvers()
        calls.push({ resultId, unit, signal })
        pending.push(promise)
        return promise.promise
      },
    },
  })
  return { report, calls, pending }
}

test('same result and unit while loading is idempotent', async () => {
  const context = setup()
  const first = context.report.open(150, 'ha')
  const second = context.report.open(150, 'ha')
  assert.equal(context.calls.length, 1)
  context.pending[0].resolve(new Blob(['pdf'], { type: 'application/pdf' }))
  await Promise.all([first, second])
  assert.equal(context.report.status.value, 'ready')
})

test('changing unit while loading cancels old request and keeps new blob', async () => {
  const context = setup()
  const first = context.report.open(150, 'ha')
  const second = context.report.open(150, 'm2')
  assert.equal(context.calls.length, 2)
  assert.equal(context.calls[0].signal.aborted, true)
  context.pending[0].resolve(new Blob(['old'], { type: 'application/pdf' }))
  context.pending[1].resolve(new Blob(['new'], { type: 'application/pdf' }))
  await Promise.all([first, second])
  assert.equal(context.report.status.value, 'ready')
  assert.equal(context.report.unit.value, 'm2')
  assert.equal(await context.report.blob.value.text(), 'new')
})

test('report errors show the specific missing source periods and resource categories', async () => {
  const context = setup()
  const error = {
    isAxiosError: true,
    response: {
      status: 409,
      data: new Blob([JSON.stringify({
        message: '报告所需资源缺失',
        data: { error_code: 'REPORT_ITEMS_MISSING', status: 'SUCCEEDED', actions: ['check_result'], missing_items: [
          { period: 'before', resource: 'area' },
          { period: 'after', resource: 'original' },
        ] },
      })], { type: 'application/json' }),
    },
  }
  const promise = context.report.open(150, 'ha')
  context.pending[0].reject(error)
  await promise
  assert.equal(context.report.status.value, 'error')
  assert.equal(context.report.error.value,
    '检测结果已保存。报告暂时无法生成。请关闭预览，核对变化前面积统计、变化后原图是否可用。')
})

test('缺少用于生成报告的后台文件时，让开发人员检查具体资料', async () => {
  const context = setup()
  const request = context.report.open(150, 'ha')
  context.pending[0].reject({
    isAxiosError: true,
    response: { status: 409, data: { code: 409, data: {
      error_code: 'REPORT_ITEMS_MISSING', status: 'SUCCEEDED',
      missing_items: [{ period: 'before', resource: 'mask' }, { resource: 'transition_artifact' }],
    } } },
  })
  await request
  assert.equal(context.report.error.value,
    '检测结果已保存。变化前分类图或有效区域文件、变化图或图例暂时不可用，无法生成报告。请联系开发人员。')
})

test('生成已保存的二值报告时发现栅格损坏，说明原因并引导重新检查原结果', async () => {
  const { report, calls, pending } = setup()
  const request = report.open('0123456789abcdef0123456789abcdef', 'ha')
  pending[0].reject({
    isAxiosError: true,
    response: { status: 409, data: new Blob([JSON.stringify({
      code: 409,
      message: '二值检测结果文件已损坏',
      data: {
        error_code: 'REPORT_ITEMS_MISSING', status: 'SUCCEEDED', raster_status: 'corrupt',
        missing_items: [{ resource: 'raster' }], actions: ['check_result'],
      },
    })], { type: 'application/json' }) },
  })
  await request
  assert.equal(report.status.value, 'error')
  assert.equal(report.error.value, '检测结果已保存。二值检测结果文件已损坏。请关闭预览后点“重新检查”。')
  assert.equal(report.blobUrl.value, null)
  assert.equal(calls.length, 1)
})

test('二值报告缺原图时仍提示核对原图', async () => {
  const { report, pending } = setup()
  const request = report.open('0123456789abcdef0123456789abcdef', 'ha')
  pending[0].reject({
    isAxiosError: true,
    response: { status: 409, data: { code: 409, message: '前期原图无法读取', data: {
      error_code: 'REPORT_ITEMS_MISSING', status: 'SUCCEEDED', missing_items: [{ period: 'before', resource: 'original' }],
    } } },
  })
  await request
  assert.equal(report.error.value, '检测结果已保存。报告暂时无法生成。请关闭预览，核对前期原图是否可用。')
})

test('报告暂时读不到分类图时保留检测结果，只在员工重试后请求同一份报告', async () => {
  const context = setup()
  const request = context.report.open(150, 'ha')
  context.pending[0].reject({
    isAxiosError: true,
    response: { status: 409, data: { code: 409, data: {
      error_code: 'RESOURCE_BUSY', status: 'SUCCEEDED', retryable: true, auto_retry: false, actions: ['retry'],
    } } },
  })
  await request
  assert.equal(context.report.error.value, '检测结果已保存。暂时读不到分类图，报告还没生成。请稍后点“重试”。')
  assert.equal(context.calls.length, 1)
  const retry = context.report.retry()
  assert.equal(context.calls[1].resultId, 150)
  assert.equal(context.calls[1].unit, 'ha')
  context.pending[1].resolve(new Blob(['pdf'], { type: 'application/pdf' }))
  await retry
  assert.equal(context.report.status.value, 'ready')
})

test('报告内部异常且检测状态未知时，只说明本次未能打开报告', async () => {
  const context = setup()
  const promise = context.report.open(150, 'ha')
  context.pending[0].reject({
    isAxiosError: true,
    response: {
      status: 500,
      data: {
        code: 500, message: '服务器出现问题，请联系开发人员',
        data: { error_code: 'INTERNAL_ERROR', trace_id: 'report-diagnostic' },
      },
    },
  })
  await promise
  assert.equal(context.report.status.value, 'error')
  assert.equal(context.report.error.value, '系统暂时无法打开报告，请联系开发人员。')
})

for (const [name, status, data] of [
  ['网关 502', 502, new Blob(['Bad Gateway'])],
  ['空文件', 200, new Blob([])],
  ['HTTP 200 的 HTML 页面', 200, new Blob(['<html>Proxy</html>'])],
  ['截断的 PDF', 200, new Blob(['%PDF-1.7\n'])],
]) {
  test(`预览 PDF 失败（${name}）时说明如何重试，并在成功前保持报告不可下载`, async () => {
    const { report, calls, pending } = setup()
    const request = report.open(150, 'ha')
    pending[0].reject(new AxiosError('报告暂时打不开', AxiosError.ERR_BAD_RESPONSE, undefined, undefined, {
      status, data,
    }))
    await request
    assert.equal(report.status.value, 'error')
    assert.equal(report.blob.value, null)
    assert.equal(report.blobUrl.value, null)
    assert.equal(report.error.value, '报告暂时打不开，请稍后点“重试”。')

    const retry = report.retry()
    assert.equal(calls[1].resultId, 150)
    assert.equal(calls[1].unit, 'ha')
    pending[1].resolve(new Blob(['pdf'], { type: 'application/pdf' }))
    await retry
    assert.equal(report.status.value, 'ready')
  })
}

for (const [name, status, data, expected] of [
  ['登录过期', 401, null, '登录已过期，请重新登录'],
  ['业务拒绝', 409, { code: 409, message: '报告使用的面积单位无效，请重新选择' },
    '报告使用的面积单位无效，请重新选择'],
  ['结果已保存但服务器出现问题', 500, { code: 500, data: { error_code: 'INTERNAL_ERROR', status: 'SUCCEEDED' } },
    '结果已保存，系统暂时无法打开报告，请联系开发人员。'],
]) {
  test(`报告预览保留${name}的专用提示`, async () => {
    const { report, pending } = setup()
    const request = report.open(150, 'ha')
    pending[0].reject(new AxiosError('Request failed', undefined, undefined, undefined, { status, data }))
    await request
    assert.equal(report.error.value, expected)
  })
}

test('new request clears old blob before the replacement arrives', async () => {
  const context = setup()
  const first = context.report.open(150, 'ha')
  context.pending[0].resolve(new Blob(['old'], { type: 'application/pdf' }))
  await first
  assert.equal(context.report.status.value, 'ready')

  const second = context.report.open(150, 'm2')
  assert.equal(context.report.blobUrl.value, null)
  assert.equal(context.report.blob.value, null)
  context.pending[1].resolve(new Blob(['new'], { type: 'application/pdf' }))
  await second
  assert.equal(await context.report.blob.value.text(), 'new')
})

test('downloading releases the download URL and preserves the open PDF preview', async () => {
  const context = setup()
  const originalDocument = globalThis.document
  const anchors = []
  globalThis.document = {
    createElement() {
      const anchor = {
        href: '', download: '',
        click() {
          anchors.push({ filename: this.download, href: this.href, response: fetch(this.href) })
        },
      }
      return anchor
    },
  }
  try {
    const request = context.report.open(150, 'ha')
    context.pending[0].resolve(new Blob(['pdf'], { type: 'application/pdf' }))
    await request
    const previewHref = context.report.blobUrl.value
    context.report.download('report.pdf')
    const [{ href, filename, response }] = anchors
    assert.equal(filename, 'report.pdf')
    assert.equal(await (await response).text(), 'pdf')
    await setTimeout(0)
    await assert.rejects(fetch(href))
    assert.equal(context.report.blobUrl.value, previewHref)
    assert.equal(await (await fetch(previewHref)).text(), 'pdf')
    assert.equal(context.calls.length, 1)
    context.report.close()
    await assert.rejects(fetch(previewHref))
  } finally {
    context.report.close()
    globalThis.document = originalDocument
  }
})
