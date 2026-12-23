import assert from 'node:assert/strict'
import test from 'node:test'
import { AxiosError } from 'axios'
import { createTestServer } from '../support/vite.mjs'

const server = await createTestServer({
  server: { hmr: false },
})

const { useHistoryImagePreview } = await server.ssrLoadModule(
  '/src/composables/history/useHistoryImagePreview.ts',
)

test.after(async () => {
  await server.close()
})

test('打开源影像后读取当前有权限的影像详情，关闭时清空内容', async () => {
  const calls = []
  const preview = useHistoryImagePreview(async (imageId, expectedSha256) => {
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
  const preview = useHistoryImagePreview(async imageId => {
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

test('打开历史原图遇服务器内部错误时说明原图打不开，保留开发人员提示', async () => {
  const preview = useHistoryImagePreview(async () => {
    throw new AxiosError('Request failed with status code 500', 'ERR_BAD_RESPONSE', undefined, undefined, {
      status: 500, data: { code: 500, data: { error_code: 'INTERNAL_ERROR' } },
    })
  })

  await preview.open(2, 'b'.repeat(64))
  assert.equal(preview.view.value.status, 'error')
  assert.equal(preview.view.value.error, '这张原图暂时打不开。服务器出现问题，请联系开发人员。')
})

test('快速切换两期影像时忽略先发后到的旧响应', async () => {
  const oldRequest = Promise.withResolvers()
  const preview = useHistoryImagePreview(imageId => (
    imageId === 3 ? oldRequest.promise : Promise.resolve({ id: imageId })
  ))

  const oldOpen = preview.open(3, 'c'.repeat(64))
  await preview.open(4, 'd'.repeat(64))
  oldRequest.resolve({ id: 3 })
  await oldOpen

  assert.equal(preview.view.value.image.id, 4)
})

test('关闭仍在加载的预览后，旧请求失败也不会重新显示错误', async () => {
  const deferred = Promise.withResolvers()
  const preview = useHistoryImagePreview(() => deferred.promise)
  const open = preview.open(3, 'c'.repeat(64))
  preview.close()
  deferred.reject(new Error('已关闭影像读取失败'))
  await open
  assert.deepEqual(preview.view.value, { visible: false, image: null, status: 'idle', error: null })
})
