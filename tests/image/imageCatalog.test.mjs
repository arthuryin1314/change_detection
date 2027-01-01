import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import axios from 'axios'
import { pngFile } from '../support/responseFile.mjs'
import { createTestServer } from '../support/vite.mjs'
import { installTestStorage } from '../support/webStorage.mjs'

const requests = []
let responseData
const originalAdapter = axios.defaults.adapter

axios.defaults.adapter = async config => {
  requests.push(config)
  return {
    data: responseData instanceof Blob ? responseData : { code: 200, message: 'success', data: responseData },
    status: 200,
    statusText: 'OK',
    headers: {},
    config,
  }
}

const server = await createTestServer({
  plugins: [{
    name: 'request-dependencies',
    enforce: 'pre',
    resolveId(id) {
      const normalized = id.replaceAll('\\', '/')
      if (id === '@/stores/users' || normalized.endsWith('/src/stores/users')) return '\0mock:store'
      if (id === '@/router' || normalized.endsWith('/src/router')) return '\0mock:router'
    },
    load(id) {
      if (id === '\0mock:store') {
        return 'export const useUsersStore = () => ({ token: globalThis.__imageCatalogTestToken, userInfo: null })'
      }
      if (id === '\0mock:router') {
        return 'export default { replace: async () => {} }'
      }
    },
  }],
})

const { default: request } = await server.ssrLoadModule('/src/utils/http/request.ts')
const images = await server.ssrLoadModule('/src/api/image/catalog.ts')
const uploads = await server.ssrLoadModule('/src/api/image/uploads.ts')
const drafts = await server.ssrLoadModule('/src/views/image/imageUploadDrafts.ts')
const models = await server.ssrLoadModule('/src/api/model/catalog.ts')
const { segmentImage } = await server.ssrLoadModule('/src/api/identification/segment.ts')

after(async () => {
  await server.close()
  axios.defaults.adapter = originalAdapter
})

test('request unwraps the common response envelope', async () => {
  requests.length = 0
  responseData = { id: 1 }

  assert.deepEqual(await request.get('/example'), { id: 1 })
  assert.equal(requests[0].url, '/example')
  assert.equal(requests[0].method, 'get')
})

test('queryImages delegates the query unchanged', async () => {
  requests.length = 0
  responseData = {
    items: [{ id: 1, image_name: '杭州影像' }],
    total: 21,
    page: 2,
    pageSize: 10,
    totalPages: 3,
  }

  assert.deepEqual(await images.queryImages({ page: 2, pageSize: 10 }), responseData)
  assert.equal(requests[0].url, '/images')
  assert.equal(requests[0].method, 'get')
  assert.deepEqual(requests[0].params, { page: 2, pageSize: 10 })
})

test('queryImages delegates keyword pagination to the backend', async () => {
  requests.length = 0
  responseData = {
    items: [{ id: 3, image_name: '影像 3' }],
    total: 3,
    page: 2,
    pageSize: 2,
    totalPages: 2,
  }

  assert.deepEqual(
    await images.queryImages({ page: 2, pageSize: 2, keyword: '影像' }),
    responseData,
  )
  assert.equal(requests[0].url, '/images')
  assert.equal(requests[0].method, 'get')
  assert.deepEqual(requests[0].params, { page: 2, pageSize: 2, keyword: '影像' })
})

test('getImageDetails returns the unwrapped record', async () => {
  requests.length = 0
  responseData = { id: 7, image_name: '详情影像' }

  assert.deepEqual(await images.getImageDetails(7), responseData)
  assert.equal(requests[0].url, '/images/7')
  assert.equal(requests[0].method, 'get')
})

test('原图预检和写入冲突只识别接口规定的版本格式', async () => {
  const signal = new AbortController().signal
  const references = [{ kind: 'identification', business_id: 'result-7', task_id: 41, status: 'FAILED', history_available: false }]
  const valid = { image_id: 7, image_version: 'b'.repeat(32), references }
  responseData = valid
  assert.deepEqual(await images.getImageMutationPreview(7, signal), valid)

  function conflict(preview) {
    return new axios.AxiosError('409', axios.AxiosError.ERR_BAD_REQUEST, undefined, undefined, {
      status: 409, data: { code: 409, data: { ...preview, error_code: 'IMAGE_REFERENCED' } },
    })
  }
  assert.deepEqual(images.readImageMutationConflict(conflict(valid), 7), { code: 'IMAGE_REFERENCED', preview: valid })
  for (const image_version of ['abc', 'A'.repeat(32), 'g'.repeat(32)]) {
    responseData = { ...valid, image_version }
    await assert.rejects(images.getImageMutationPreview(7, signal), { code: axios.AxiosError.ERR_BAD_RESPONSE })
    assert.equal(images.readImageMutationConflict(conflict(responseData), 7), undefined)
  }
})

test('本机替换草稿识别合规版本并保留没有版本字段的旧草稿', t => {
  const { entries, storage } = installTestStorage(t)
  Object.defineProperty(storage, 'length', { get: () => entries.size })
  storage.key = index => [...entries.keys()][index] ?? null
  const storedDrafts = ['b'.repeat(32), 'B'.repeat(32), 'too-short', undefined].map((version, index) => ({
    upload: {
      uploadId: String(index).repeat(32), purpose: 'replace', targetImageId: 7, targetImageVersion: version,
      fileName: 'scene.tif', fileSize: 4, chunkSize: 4, totalChunks: 1, fileHash: 'a'.repeat(32), hashAlgorithm: 'md5',
    },
    metadata: {
      imageName: '旧图', resolutionX: '1', resolutionY: '1', captureDate: '2026-01-01', satellite: '', imageType: '',
    },
  }))
  for (const draft of storedDrafts) drafts.saveImageUploadDraft(1, draft)
  assert.deepEqual(drafts.listImageUploadDrafts(1).map(draft => draft.upload.uploadId), ['0'.repeat(32), '3'.repeat(32)])
})

test('影像地图通过当前账号请求指定图层和范围，旧影像省略内容版本', async t => {
  requests.length = 0
  globalThis.__imageCatalogTestToken = 'test-map-session'
  t.after(() => { delete globalThis.__imageCatalogTestToken })
  responseData = pngFile
  const grid = { bbox: [0, 1, 256, 257], width: 256, height: 256 }
  const signal = new AbortController().signal
  const version = 'a'.repeat(32)
  assert.equal(await images.getImageMap({ id: 7, layer_name: 'river', content_version: version }, grid, signal), responseData)
  assert.equal(requests[0].baseURL, '/api')
  assert.equal(requests[0].url, '/images/7/map')
  assert.equal(requests[0].headers.get('Authorization'), 'Bearer test-map-session')
  assert.equal(requests[0].signal, signal)
  assert.deepEqual(requests[0].params, { layer_name: 'river', content_version: version, bbox: '0,1,256,257', width: 256, height: 256 })
  await images.getImageMap({ id: 7, layer_name: 'river', content_version: null }, grid, signal)
  assert.deepEqual(requests[1].params, { layer_name: 'river', bbox: '0,1,256,257', width: 256, height: 256 })
})

test('getImageDetails can require the historical content version', async () => {
  requests.length = 0
  responseData = { id: 9 }

  await images.getImageDetails(9, 'f'.repeat(64))

  assert.equal(requests[0].url, '/images/9')
  assert.deepEqual(requests[0].params, { expected_sha256: 'f'.repeat(64) })
})

test('getModelList delegates callable land-cover catalog filters', async () => {
  requests.length = 0
  responseData = {
    items: [{ id: 10, model_name: '地物模型' }],
    total: 1,
    page: 1,
    pageSize: 100,
  }

  const params = {
    page: 1,
    pageSize: 100,
    modelType: 'land-cover',
    business: 'land-cover',
  }
  assert.deepEqual(await models.getModelList(params), responseData)
  assert.equal(requests[0].url, '/models/list')
  assert.equal(requests[0].method, 'get')
  assert.deepEqual(requests[0].params, params)
})

test('image upload api keeps session, multipart and save configuration', async () => {
  requests.length = 0
  const beginInput = {
    uploadId: 'a'.repeat(32),
    purpose: 'create',
    fileName: 'river.tif',
    fileSize: 4,
    chunkSize: 4,
    totalChunks: 1,
    fileHash: 'b'.repeat(32),
    hashAlgorithm: 'md5',
  }
  responseData = {
    uploadId: beginInput.uploadId, purpose: 'create', targetImageId: null, uploadedChunks: [], totalChunks: 1,
    uploadedBytes: 0, fileSize: 4, expiresAt: '2027-01-31T08:00:00.000Z',
    status: 'uploading', resultImageId: null, resultContentVersion: null,
  }
  assert.deepEqual(await uploads.beginImageUpload(beginInput), responseData)
  assert.equal(requests[0].url, '/images/uploads')
  assert.equal(requests[0].method, 'post')
  assert.equal(requests[0].silentError, true)
  assert.deepEqual(JSON.parse(requests[0].data), beginInput)

  const chunk = new Blob(['data'])
  const controller = new AbortController()
  responseData = { ...responseData, uploadedChunks: [0], uploadedBytes: 4, status: 'awaiting_confirmation' }
  await uploads.uploadImageChunk(beginInput, 0, chunk, controller.signal)
  assert.equal(requests[1].url, `/images/uploads/${beginInput.uploadId}/chunks/0`)
  assert.equal(requests[1].method, 'put')
  assert.ok(requests[1].timeout >= 192_000)
  assert.equal(requests[1].signal, controller.signal)
  assert.equal(requests[1].silentError, true)
  assert.equal(requests[1].data.get('chunk').size, chunk.size)

  const data = new FormData()
  data.append('imageName', '河流影像')
  responseData = { id: 7, image_name: '河流影像' }
  assert.deepEqual(await images.createImage(data), responseData)
  assert.equal(requests[2].url, '/images')
  assert.equal(requests[2].method, 'post')
  assert.equal(requests[2].timeout, 300000)

  await images.updateImage(7, data)
  assert.equal(requests[3].url, '/images/7')
  assert.equal(requests[3].method, 'put')
  assert.equal(requests[3].timeout, 300000)
})

test('替换原图已失效时，已接收分片返回的过期回执可直接结束传输', async () => {
  const upload = { uploadId: 'a'.repeat(32), purpose: 'replace', targetImageId: 7, targetImageVersion: 'b'.repeat(32),
    fileSize: 4, chunkSize: 4, totalChunks: 1, fileName: 'river.tif', fileHash: 'c'.repeat(32), hashAlgorithm: 'md5' }
  responseData = { uploadId: upload.uploadId, purpose: 'replace', targetImageId: 7, totalChunks: 1, fileSize: 4,
    uploadedBytes: 0, uploadedChunks: [], expiresAt: null, status: 'expired', resultImageId: null, resultContentVersion: null }
  assert.deepEqual(await uploads.uploadImageChunk(upload, 0, new Blob(['data'])), responseData)
})

test('segmentation keeps its long timeout', async () => {
  requests.length = 0
  const payload = {
    image_id: 1,
    model_id: 10,
    bbox: '0,0,1,1',
    width: 1,
    height: 1,
    srs: 'EPSG:4326',
    classes: [1, 2],
  }
  responseData = { image: 'result', bbox: payload.bbox }
  assert.deepEqual(await segmentImage(payload), responseData)
  assert.equal(requests[0].timeout, 300000)
  assert.equal(requests[0].silentError, true)
  assert.deepEqual(JSON.parse(requests[0].data), payload)
})
