import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { hmr: false, middlewareMode: true },
})

const { createHistoryImagePreview } = await server.ssrLoadModule(
  '/src/views/history/historyImagePreview.ts',
)

test.after(async () => {
  await server.close()
})

test('打开源影像后读取当前有权限的影像详情，关闭时清空内容', async () => {
  const calls = []
  const preview = createHistoryImagePreview(async (imageId, expectedSha256) => {
    calls.push({ imageId, expectedSha256 })
    return { id: imageId, image_name: '提交来源影像' }
  })

  await preview.open(17, 'a'.repeat(64))

  assert.deepEqual(calls, [{ imageId: 17, expectedSha256: 'a'.repeat(64) }])
  assert.equal(preview.view.value.visible, true)
  assert.equal(preview.view.value.status, 'ready')
  assert.equal(preview.view.value.image.id, 17)

  preview.close()
  assert.equal(preview.view.value.visible, false)
  assert.equal(preview.view.value.image, null)
})

test('源影像无权访问或读取失败时给出明确错误，不保留旧影像', async () => {
  const preview = createHistoryImagePreview(async imageId => {
    if (imageId === 1) return { id: 1, image_name: '旧影像' }
    throw new Error('源影像不存在或无权访问')
  })

  await preview.open(1, 'a'.repeat(64))
  await preview.open(2, 'b'.repeat(64))

  assert.equal(preview.view.value.visible, true)
  assert.equal(preview.view.value.status, 'error')
  assert.equal(preview.view.value.image, null)
  assert.equal(preview.view.value.error, '源影像不存在或无权访问')
})

test('快速切换两期影像时忽略先发后到的旧响应', async () => {
  const oldRequest = Promise.withResolvers()
  const preview = createHistoryImagePreview(imageId => (
    imageId === 3 ? oldRequest.promise : Promise.resolve({ id: imageId })
  ))

  const oldOpen = preview.open(3, 'c'.repeat(64))
  await preview.open(4, 'd'.repeat(64))
  oldRequest.resolve({ id: 3 })
  await oldOpen

  assert.equal(preview.view.value.image.id, 4)
})
