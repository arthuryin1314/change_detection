import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true },
})
const { useChangeReport } = await server.ssrLoadModule('/src/views/change/useChangeReport.ts')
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

test('legacy report errors are parsed from blob JSON', async () => {
  const context = setup()
  const error = {
    isAxiosError: true,
    response: {
      data: new Blob([JSON.stringify({ message: '单期面积未保存或不完整', data: { missing_items: [{ period: 'before', resource: 'area' }] } })], { type: 'application/json' }),
    },
  }
  const promise = context.report.open(150, 'ha')
  context.pending[0].reject(error)
  await promise
  assert.equal(context.report.status.value, 'error')
  assert.match(context.report.error.value, /before：area/)
})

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

test('download uses the current blob URL without requesting another report', async () => {
  const context = setup()
  const originalCreateObjectURL = URL.createObjectURL
  const originalRevokeObjectURL = URL.revokeObjectURL
  const originalDocument = globalThis.document
  let createdBlob = null
  const anchors = []
  URL.createObjectURL = blob => {
    createdBlob = blob
    return 'blob:current-report'
  }
  URL.revokeObjectURL = () => {}
  globalThis.document = {
    createElement() {
      const anchor = { href: '', download: '', click() { anchors.push(this) } }
      return anchor
    },
  }
  try {
    const request = context.report.open(150, 'ha')
    context.pending[0].resolve(new Blob(['pdf'], { type: 'application/pdf' }))
    await request
    context.report.download('report.pdf')
    assert.equal(anchors.length, 1)
    assert.equal(anchors[0].href, 'blob:current-report')
    assert.equal(anchors[0].download, 'report.pdf')
    assert.equal(createdBlob.type, 'application/pdf')
    assert.equal(context.calls.length, 1)
  } finally {
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
    globalThis.document = originalDocument
  }
})
