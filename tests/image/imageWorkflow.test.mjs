import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test, { after } from 'node:test'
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
        || normalized.endsWith('/src/api/image/catalog')
        || normalized.endsWith('/src/api/image/catalog.ts')
      ) {
        return '\0image-workflow-api'
      }
    },
    load(id) {
      if (id === '\0image-workflow-api') {
        return `
          export const beginImageUpload = input => globalThis.__imageWorkflowApi.begin(input)
          export const uploadImageChunk = (uploadId, index, chunk) =>
            globalThis.__imageWorkflowApi.chunk(uploadId, index, chunk)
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
const CHUNK_SIZE = 10 * 1024 * 1024

after(async () => {
  await server.close()
  delete globalThis.__imageWorkflowApi
})

function resetCalls() {
  Object.values(calls).forEach(items => { items.length = 0 })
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

function boundaryFiles() {
  return [
    new File(['shp'], 'boundary.shp'),
    new File(['dbf'], 'boundary.dbf'),
    new File(['prj'], 'boundary.prj'),
  ]
}

const metadata = {
  imageName: '河流影像',
  resolution: 10,
  captureDate: '2026-08-29',
  satellite: '高分一号',
  imageType: '多光谱',
  regionCode: '330100',
}

test('createImage resumes chunks with three workers and two retries', async () => {
  resetCalls()
  const attempts = new Map()
  const progress = []
  let active = 0
  let maxActive = 0
  const record = { id: 7, image_name: metadata.imageName }

  globalThis.__imageWorkflowApi = {
    async begin(input) {
      calls.begin.push(input)
      return { uploadId: 'upload-1', uploadedChunks: [1], totalChunks: 4 }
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

  const image = await workflow.createImage({
    ...metadata,
    imageFile: largeFile('river.tif', 4),
    boundaryFiles: boundaryFiles(),
  }, item => progress.push(item))

  assert.equal(image, record)
  assert.equal(calls.begin[0].fileName, 'river.tif')
  assert.equal(calls.begin[0].chunkSize, CHUNK_SIZE)
  assert.equal(calls.begin[0].totalChunks, 4)
  assert.equal(calls.begin[0].fileHash, createHash('md5').update('xxxx').digest('hex'))
  assert.equal(maxActive, 3)
  assert.deepEqual([...attempts.entries()].sort(), [[0, 1], [2, 3], [3, 1]])
  assert.equal(calls.chunks.some(call => call.index === 1), false)

  const data = calls.create[0]
  assert.equal(data.get('uploadId'), 'upload-1')
  assert.equal(data.get('imageName'), metadata.imageName)
  assert.equal(data.get('captureDate'), metadata.captureDate)
  assert.equal(data.getAll('boundaryFiles').length, 3)
  assert.deepEqual(progress.at(-1), {
    phase: 'saving',
    percentage: 100,
    uploadedChunks: 4,
    totalChunks: 4,
  })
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
  assert.equal(calls.update[0].data.getAll('boundaryFiles').length, 0)
})

test('createImage stops after two chunk retries', async () => {
  resetCalls()
  let attempts = 0
  globalThis.__imageWorkflowApi = {
    async begin() {
      return { uploadId: 'upload-failed', uploadedChunks: [], totalChunks: 1 }
    },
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
    boundaryFiles: boundaryFiles(),
  }), /chunk failed/)
  assert.equal(attempts, 3)
})

test('会话切换取消分片时不重试、不再提交后续分片和合并', async () => {
  const started = Promise.withResolvers()
  const pending = Promise.withResolvers()
  const indexes = []
  globalThis.__imageWorkflowApi = {
    async begin() { return { uploadId: 'outgoing-upload', uploadedChunks: [], totalChunks: 4 } },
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
    boundaryFiles: boundaryFiles(),
  }), { code: 'ERR_CANCELED' })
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
    ...metadata, imageFile: file, boundaryFiles: boundaryFiles(),
  }, undefined, controller.signal), { name: 'AbortError' })
  await hashRead.promise
  controller.abort()
  pending.resolve(Uint8Array.of(7).buffer)
  await upload
})

test('createImage stops all workers before reporting a chunk failure', async () => {
  resetCalls()
  globalThis.__imageWorkflowApi = {
    async begin() {
      return { uploadId: 'upload-failed', uploadedChunks: [], totalChunks: 6 }
    },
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
    boundaryFiles: boundaryFiles(),
  }), /chunk failed/)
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
    async begin() {
      return { uploadId: 'upload-slices', uploadedChunks: [], totalChunks: 3 }
    },
    async chunk(uploadId, index, chunk) {
      calls.chunks.push({ uploadId, index, chunk })
      chunkSizes[index] = chunk.size
    },
    async create() {
      return { id: 10, image_name: metadata.imageName }
    },
    async update() {
      throw new Error('unexpected update')
    },
  }

  await workflow.createImage({
    ...metadata,
    imageFile: file,
    boundaryFiles: boundaryFiles(),
  })

  assert.deepEqual(chunkSizes, [CHUNK_SIZE, CHUNK_SIZE, 7])
})

test('editImage uploads a replacement image and optional boundaries', async () => {
  resetCalls()
  globalThis.__imageWorkflowApi = {
    async begin(input) {
      calls.begin.push(input)
      return { uploadId: 'upload-2', uploadedChunks: [], totalChunks: 1 }
    },
    async chunk(uploadId, index, chunk) {
      calls.chunks.push({ uploadId, index, chunk })
    },
    async create() {
      throw new Error('unexpected create')
    },
    async update(imageId, data) {
      calls.update.push({ imageId, data })
      return { id: imageId, image_name: metadata.imageName }
    },
  }

  await workflow.editImage(9, {
    ...metadata,
    imageFile: largeFile('replacement.tif', 1),
    boundaryFiles: boundaryFiles(),
  })

  assert.equal(calls.update[0].data.get('uploadId'), 'upload-2')
  assert.equal(calls.update[0].data.getAll('boundaryFiles').length, 3)
})
