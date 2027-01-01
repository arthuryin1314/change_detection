import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import test, { after } from 'node:test'
import { setImmediate } from 'node:timers'
import { AxiosError, CanceledError } from 'axios'
import { createTestServer } from '../support/vite.mjs'

const calls = {
  begin: [],
  chunks: [],
  create: [],
  update: [],
}

globalThis.__imageWorkflowApi = {}

const server = await createTestServer({
  plugins: [{
    name: 'image-workflow-api',
    enforce: 'pre',
    resolveId(id) {
      const normalized = id.replaceAll('\\', '/')
      if (
        id === '@/api/image/catalog'
        || id === '@/api/image/uploads'
        || normalized.endsWith('/src/api/image/catalog')
        || normalized.endsWith('/src/api/image/catalog.ts')
        || normalized.endsWith('/src/api/image/uploads')
        || normalized.endsWith('/src/api/image/uploads.ts')
      ) {
        return '\0image-workflow-api'
      }
    },
    load(id) {
      if (id === '\0image-workflow-api') {
        return `
          const confirmed = new Map()
          const snapshot = (upload, parts) => {
            const uploadedBytes = [...parts].reduce((bytes, part) =>
              bytes + Math.min(upload.chunkSize, upload.fileSize - part * upload.chunkSize), 0)
            return { uploadId: upload.uploadId, fileSize: upload.fileSize, uploadedBytes,
              uploadedChunks: [...parts], totalChunks: upload.totalChunks,
              status: parts.size === upload.totalChunks ? 'awaiting_confirmation' : 'uploading' }
          }
          export const beginImageUpload = async input => {
            const result = await globalThis.__imageWorkflowApi.begin(input)
            confirmed.set(input.uploadId, new Set(result.uploadedChunks))
            return result
          }
          export const getImageUpload = async upload => globalThis.__imageWorkflowApi.get
            ? globalThis.__imageWorkflowApi.get(upload.uploadId)
            : snapshot(upload, confirmed.get(upload.uploadId))
          export const setImageUploadPaused = (upload, paused) => globalThis.__imageWorkflowApi.pause(upload, paused)
          export const uploadImageChunk = async (upload, index, chunk) => {
            const result = await globalThis.__imageWorkflowApi.chunk(upload.uploadId, index, chunk)
            if (result !== undefined) return result
            const parts = confirmed.get(upload.uploadId)
            parts.add(index)
            return snapshot(upload, parts)
          }
          export const createImage = data => globalThis.__imageWorkflowApi.create(data)
          export const updateImage = (imageId, data) =>
            globalThis.__imageWorkflowApi.update(imageId, data)
        `
      }
      if (id.replaceAll('\\', '/').endsWith('/src/utils/http/request.ts')) {
        return 'export default { get: async () => { throw new Error("unexpected status request") } }'
      }
    },
  }],
})

const workflow = await server.ssrLoadModule('/src/views/image/imageWorkflow.ts')
const CHUNK_SIZE = 32 * 1024 * 1024

after(async () => {
  await server.close()
  delete globalThis.__imageWorkflowApi
})

function resetCalls() {
  Object.values(calls).forEach(items => { items.length = 0 })
}

const uploadOptions = { remember() {} }

function uploading({ uploadId, totalChunks, fileSize, chunkSize }, uploadedChunks = []) {
  const uploadedBytes = uploadedChunks.reduce((bytes, index) =>
    bytes + Math.min(chunkSize, fileSize - index * chunkSize), 0)
  return { uploadId, totalChunks, uploadedChunks, fileSize, uploadedBytes, status: 'uploading' }
}

function largeFile(name, totalChunks) {
  return {
    name,
    size: CHUNK_SIZE * (totalChunks - 1) + 1,
    slice() {
      return new Blob(['x'])
    },
  }
}

const metadata = {
  imageName: '河流影像',
  resolutionX: '10',
  resolutionY: '10',
  captureDate: '2026-08-29',
  satellite: '高分一号',
  imageType: '多光谱',
  regionCode: '330100',
}

test('同一文件两次新增各有独立编号，开始请求前记录资料和目标', async () => {
  const drafts = []
  const ids = []
  globalThis.__imageWorkflowApi = {
    async begin(input) {
      const draft = drafts.find(item => item.upload.uploadId === input.uploadId)
      assert.ok(draft, '第一次请求前应已有本次上传记录')
      assert.equal(draft.metadata.imageName, metadata.imageName)
      assert.equal(draft.upload.purpose, 'create')
      assert.equal(input.hashAlgorithm, 'sha256-parts-v1')
      assert.match(input.uploadId, /^[a-f0-9]{32}$/u)
      ids.push(input.uploadId)
      return { uploadId: input.uploadId, uploadedChunks: [0], totalChunks: 1, status: 'awaiting_confirmation' }
    },
    async create(data) {
      assert.ok(ids.includes(data.get('uploadId')))
      return { id: ids.length, content_version: 'f'.repeat(32) }
    },
  }
  const input = { ...metadata, imageFile: largeFile('same.tif', 1) }
  await workflow.createImage(input, { remember: draft => drafts.push(draft) })
  await workflow.createImage(input, { remember: draft => drafts.push(draft) })
  assert.notEqual(ids[0], ids[1])
})

test('恢复先查本次编号，已保存时无需文件或再次提交', async () => {
  const uploadId = '0123456789abcdef0123456789abcdef'
  let draft
  globalThis.__imageWorkflowApi = {
    async begin(input) {
      return { ...uploading(input, [0]), status: 'awaiting_confirmation' }
    },
    async create() { throw new AxiosError('save reply lost', AxiosError.ERR_NETWORK) },
  }
  await assert.rejects(workflow.createImage({
    ...metadata, imageFile: largeFile('commit.tif', 1),
  }, { remember: attempt => { draft = attempt } }), /save reply lost/u)

  const saved = {
    uploadId: draft.upload.uploadId, uploadedChunks: [], totalChunks: 1,
    status: 'saved', resultImageId: 71, resultContentVersion: uploadId, resultState: 'current',
  }
  globalThis.__imageWorkflowApi = {
    async get(id) {
      assert.equal(id, draft.upload.uploadId)
      return saved
    },
  }
  const { receipt } = await workflow.resumeImageUpload(draft, metadata, undefined, uploadOptions)
  assert.deepEqual(receipt, saved)
})

test('旧 MD5 上传恢复时拒绝同名同大小的不同文件，随后只补传缺片', async () => {
  const uploadId = 'd'.repeat(32)
  const upload = {
    uploadId, purpose: 'replace', targetImageId: 7, targetImageVersion: 'a'.repeat(32),
    fileName: 'river.tif', fileSize: 3, chunkSize: 1, totalChunks: 3,
    fileHash: createHash('md5').update('abc').digest('hex'), hashAlgorithm: 'md5',
  }
  const draft = { upload, metadata }
  const requests = []
  globalThis.__imageWorkflowApi = {
    async get(id) {
      requests.push(['check', id])
      return uploading(upload, [0, 2])
    },
    async begin(input) {
      requests.push(['begin', input.uploadId])
      assert.deepEqual(input, upload)
      return uploading(upload, [0, 2])
    },
    async chunk(id, index, part) {
      requests.push(['chunk', id, index])
      assert.equal(await part.text(), 'b')
    },
    async update(id, data) {
      requests.push(['replace', id, data.get('uploadId')])
      return { id, content_version: 'c'.repeat(32) }
    },
  }
  await assert.rejects(workflow.resumeImageUpload(draft, metadata, new File(['xyz'], upload.fileName), uploadOptions), /不一致/u)
  assert.deepEqual(requests, [['check', uploadId]])
  const result = await workflow.resumeImageUpload(draft, metadata, new File(['abc'], upload.fileName), uploadOptions)
  assert.equal(result.receipt.resultImageId, 7)
  assert.deepEqual(requests.slice(1), [['check', uploadId], ['begin', uploadId], ['chunk', uploadId, 1], ['replace', 7, uploadId]])
})

test('选择了其他文件才发现分片已收齐时拒绝保存', async () => {
  const upload = {
    uploadId: 'e'.repeat(32), purpose: 'create', fileName: 'same.tif', fileSize: 3, chunkSize: 3,
    totalChunks: 1, fileHash: createHash('md5').update('abc').digest('hex'), hashAlgorithm: 'md5',
  }
  globalThis.__imageWorkflowApi = {
    async get() { return { ...uploading(upload, [0]), status: 'awaiting_confirmation' } },
    async begin() { assert.fail('选择的文件未匹配时不应进入保存') },
  }
  const file = new File(['xyz'], upload.fileName)
  await assert.rejects(workflow.resumeImageUpload({ upload, metadata }, metadata, file, uploadOptions), /不一致/u)
})

test('新增影像只提交 TIFF，并保留分片续传与重试', async () => {
  resetCalls()
  const attempts = new Map()
  const progress = []
  let active = 0
  let maxActive = 0
  const record = { id: 7, image_name: metadata.imageName, content_version: 'f'.repeat(32) }

  globalThis.__imageWorkflowApi = {
    async begin(input) {
      calls.begin.push(input)
      return uploading(input, [1])
    },
    async chunk(uploadId, index, chunk) {
      calls.chunks.push({ uploadId, index, chunk })
      attempts.set(index, (attempts.get(index) || 0) + 1)
      active += 1
      maxActive = Math.max(maxActive, active)
      await new Promise(resolve => setTimeout(resolve, 5))
      active -= 1
      if (index === 2 && attempts.get(index) < 3) throw new AxiosError('retry', AxiosError.ERR_NETWORK)
    },
    async create(data) {
      calls.create.push(data)
      return record
    },
    async update() {
      throw new Error('unexpected update')
    },
  }

  const result = await workflow.createImage({
    ...metadata,
    imageFile: largeFile('river.tif', 4),
  }, { ...uploadOptions, onProgress: item => progress.push(item) })

  assert.equal(result.resultImageId, record.id)
  assert.equal(calls.begin[0].fileName, 'river.tif')
  assert.equal(calls.begin[0].chunkSize, CHUNK_SIZE)
  assert.equal(calls.begin[0].totalChunks, 4)
  const part = createHash('sha256').update('x').digest()
  assert.equal(calls.begin[0].fileHash, createHash('sha256').update(Buffer.concat([part, part, part, part])).digest('hex'))
  assert.equal(maxActive, 3)
  assert.deepEqual([...attempts.entries()].sort(), [[0, 1], [2, 3], [3, 1]])
  assert.equal(calls.chunks.some(call => call.index === 1), false)

  const data = calls.create[0]
  assert.equal(data.get('uploadId'), calls.begin[0].uploadId)
  assert.equal(data.get('imageName'), metadata.imageName)
  assert.equal(data.get('captureDate'), metadata.captureDate)
  assert.equal(data.has('boundaryFiles'), false)
  assert.deepEqual(progress.at(-1), { phase: 'saving' })
})

test('editImage omits optional files when metadata alone changes', async () => {
  resetCalls()
  const record = { id: 8, image_name: '更新影像' }
  globalThis.__imageWorkflowApi = {
    async begin() {
      throw new Error('unexpected upload')
    },
    async chunk() {
      throw new Error('unexpected chunk')
    },
    async create() {
      throw new Error('unexpected create')
    },
    async update(imageId, data) {
      calls.update.push({ imageId, data })
      return record
    },
  }

  assert.equal(await workflow.editImage(8, metadata), record)
  assert.equal(calls.update[0].imageId, 8)
  assert.equal(calls.update[0].data.has('uploadId'), false)
  assert.equal(calls.update[0].data.has('boundaryFiles'), false)
})

test('createImage stops after two chunk retries', async () => {
  resetCalls()
  let attempts = 0
  globalThis.__imageWorkflowApi = {
    async begin(input) { return uploading(input) },
    async chunk() {
      attempts += 1
      throw new AxiosError('chunk failed', AxiosError.ERR_NETWORK)
    },
    async create() {
      throw new Error('unexpected create')
    },
    async update() {
      throw new Error('unexpected update')
    },
  }

  await assert.rejects(workflow.createImage({
    ...metadata,
    imageFile: largeFile('failed.tif', 1),
  }, uploadOptions), /chunk failed/)
  assert.equal(attempts, 3)
})

test('分片已落盘但响应丢失时，核对已确认分片后继续保存', async () => {
  const writes = []
  let began
  globalThis.__imageWorkflowApi = {
    async begin(input) {
      began = input
      return uploading(input)
    },
    async chunk(uploadId, index) {
      writes.push(['chunk', uploadId, index])
      throw new AxiosError('response lost', AxiosError.ERR_NETWORK)
    },
    async get(uploadId) {
      writes.push(['check', uploadId])
      return { ...uploading(began, [0]), status: 'awaiting_confirmation' }
    },
    async create(data) {
      writes.push(['save', data.get('uploadId')])
      return { id: 7, content_version: 'c'.repeat(32) }
    },
  }
  await workflow.createImage({ ...metadata, imageFile: new File(['abc'], 'response-lost.tif') }, uploadOptions)
  assert.deepEqual(writes, [['chunk', began.uploadId, 0], ['check', began.uploadId], ['save', began.uploadId]])
})

test('会话切换取消分片时不重试、不再提交后续分片和合并', async () => {
  const started = Promise.withResolvers()
  const pending = Promise.withResolvers()
  const indexes = []
  globalThis.__imageWorkflowApi = {
    async begin(input) { return uploading(input) },
    async chunk(_uploadId, index) {
      indexes.push(index)
      if (indexes.length === 3) started.resolve()
      return pending.promise
    },
    async create() { assert.fail('旧会话不应发起合并') },
  }

  const upload = assert.rejects(workflow.createImage({
    ...metadata,
    imageFile: largeFile('outgoing.tif', 4),
  }, uploadOptions), { code: 'ERR_CANCELED' })
  await started.promise
  pending.reject(new CanceledError())
  await upload
  assert.deepEqual(indexes, [0, 1, 2])
})

test('计算指纹时销毁旧页面，完成读文件后也不会发起上传', async () => {
  const controller = new AbortController()
  const hashRead = Promise.withResolvers()
  const pending = Promise.withResolvers()
  const file = {
    name: 'old-account.tif',
    size: 1,
    slice() {
      hashRead.resolve()
      return { arrayBuffer: () => pending.promise }
    },
  }
  globalThis.__imageWorkflowApi = {
    async begin() { assert.fail('旧页面读完文件后不应开始上传') },
  }

  const upload = assert.rejects(workflow.createImage({
    ...metadata, imageFile: file,
  }, { ...uploadOptions, signal: controller.signal }), { name: 'AbortError' })
  await hashRead.promise
  controller.abort()
  pending.resolve(Uint8Array.of(7).buffer)
  await upload
})

test('createImage stops all workers before reporting a chunk failure', async () => {
  resetCalls()
  globalThis.__imageWorkflowApi = {
    async begin(input) { return uploading(input) },
    async chunk(uploadId, index) {
      calls.chunks.push({ uploadId, index })
      if (index === 0) throw new Error('chunk failed')
      await new Promise(resolve => setTimeout(resolve, 10))
    },
    async create() {
      throw new Error('unexpected create')
    },
    async update() {
      throw new Error('unexpected update')
    },
  }

  await assert.rejects(workflow.createImage({
    ...metadata,
    imageFile: largeFile('failed.tif', 6),
  }, uploadOptions), /chunk failed/)
  await new Promise(resolve => setTimeout(resolve, 30))

  assert.deepEqual(
    [...new Set(calls.chunks.map(call => call.index))].sort(),
    [0, 1, 2],
  )
})

test('createImage slices full chunks and the final remainder exactly', async () => {
  resetCalls()
  const chunkSizes = []
  const fileSize = CHUNK_SIZE * 2 + 7
  const file = {
    name: 'slices.tif',
    size: fileSize,
    slice(start, end) {
      return {
        size: end - start,
        async arrayBuffer() {
          return Uint8Array.of((end - start) % 251).buffer
        },
      }
    },
  }
  globalThis.__imageWorkflowApi = {
    async begin(input) { return uploading(input) },
    async chunk(uploadId, index, chunk) {
      calls.chunks.push({ uploadId, index, chunk })
      chunkSizes[index] = chunk.size
    },
    async create() {
      return { id: 10, image_name: metadata.imageName, content_version: 'f'.repeat(32) }
    },
    async update() {
      throw new Error('unexpected update')
    },
  }

  await workflow.createImage({
    ...metadata,
    imageFile: file,
  }, uploadOptions)

  assert.deepEqual(chunkSizes, [CHUNK_SIZE, CHUNK_SIZE, 7])
})

test('分片摘要并行读取，先读完尾片也按原顺序提交指纹', async context => {
  const firstRead = Promise.withResolvers()
  const started = []
  const payloads = [Uint8Array.of(11), Uint8Array.of(22)]
  const file = {
    name: 'ordered.tif',
    size: CHUNK_SIZE + 1,
    slice(start) {
      const index = start / CHUNK_SIZE
      started.push(index)
      return { arrayBuffer: () => index === 0 ? firstRead.promise : Promise.resolve(payloads[index].buffer) }
    },
  }
  const expectedHash = createHash('sha256').update(Buffer.concat(payloads.map(part =>
    createHash('sha256').update(part).digest(),
  ))).digest('hex')
  const digest = crypto.subtle.digest.bind(crypto.subtle)
  const finished = Promise.withResolvers()
  context.mock.method(crypto.subtle, 'digest', async (algorithm, input) => {
    const result = await digest(algorithm, input)
    if (input === payloads[1].buffer) finished.resolve()
    return result
  })
  let actualHash
  globalThis.__imageWorkflowApi = {
    async begin(input) {
      actualHash = input.fileHash
      return { ...uploading(input, [0, 1]), status: 'awaiting_confirmation' }
    },
    async create() { return { id: 10, content_version: 'f'.repeat(32) } },
  }
  const upload = workflow.createImage({ ...metadata, imageFile: file }, uploadOptions)
  try {
    assert.deepEqual([...started], [0, 1])
    await finished.promise
    assert.equal(actualHash, undefined)
  } finally {
    firstRead.resolve(payloads[0].buffer)
    await upload
  }
  assert.equal(actualHash, expectedHash)
})

test('尾片按实际字节计，较晚到达的旧确认不会让进度倒退', async () => {
  const fileSize = CHUNK_SIZE + 1
  const oldResponse = Promise.withResolvers()
  const confirmed = []
  let didSave = false
  globalThis.__imageWorkflowApi = {
    async begin(input) { return { ...uploading(input), fileSize, uploadedBytes: 0 } },
    async chunk(uploadId, index) {
      const base = { uploadId, totalChunks: 2, fileSize, expiresAt: '2027-01-31T08:00:00.000Z' }
      if (index === 0) {
        await oldResponse.promise
        return { ...base, status: 'uploading', uploadedChunks: [0], uploadedBytes: CHUNK_SIZE }
      }
      setImmediate(oldResponse.resolve)
      return { ...base, status: 'awaiting_confirmation', uploadedChunks: [0, 1], uploadedBytes: fileSize }
    },
    async create() {
      didSave = true
      return { id: 7, content_version: 'c'.repeat(32) }
    },
  }
  await workflow.createImage({ ...metadata, imageFile: largeFile('remainder.tif', 2) }, {
    ...uploadOptions,
    onReceipt(receipt) { confirmed.push(receipt.uploadedBytes) },
  })
  assert.deepEqual(confirmed, [0, fileSize])
  assert.equal(didSave, true)
})

test('替换影像只提交 TIFF 的上传编号和元数据', async () => {
  resetCalls()
  globalThis.__imageWorkflowApi = {
    async begin(input) {
      calls.begin.push(input)
      return uploading(input)
    },
    async chunk(uploadId, index, chunk) {
      calls.chunks.push({ uploadId, index, chunk })
    },
    async create() {
      throw new Error('unexpected create')
    },
    async update(imageId, data) {
      calls.update.push({ imageId, data })
      return { id: imageId, image_name: metadata.imageName, content_version: 'f'.repeat(32) }
    },
  }

  await workflow.replaceImage({ id: 9, version: 'b'.repeat(32) }, {
    ...metadata,
    imageFile: largeFile('replacement.tif', 1),
  }, uploadOptions)

  assert.equal(calls.begin[0].purpose, 'replace')
  assert.equal(calls.begin[0].targetImageId, 9)
  assert.equal(calls.begin[0].targetImageVersion, 'b'.repeat(32))
  assert.equal(calls.update[0].data.get('uploadId'), calls.begin[0].uploadId)
  assert.equal(calls.update[0].data.get('imageName'), metadata.imageName)
  assert.equal(calls.update[0].data.has('boundaryFiles'), false)
})
