import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import axios from 'axios'
import { createTestServer } from '../support/vite.mjs'
import { pngFile, zipFile } from '../support/responseFile.mjs'

const requests = []
let responseData
const originalAdapter = axios.defaults.adapter

axios.defaults.adapter = async config => {
  requests.push(config)
  return {
    data: config.responseType === 'blob'
      ? responseData
      : { code: 200, message: 'success', data: responseData },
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
        return 'export const useUsersStore = () => ({ token: null, userInfo: null })'
      }
      if (id === '\0mock:router') {
        return 'export default { replace: async () => {} }'
      }
    },
  }],
})

const identificationResults = await server.ssrLoadModule(
  '/src/api/identification/results.ts',
)
const changeResults = await server.ssrLoadModule(
  '/src/api/change/classification.ts',
)

after(async () => {
  await server.close()
  axios.defaults.adapter = originalAdapter
})

test('创建识别结果提交影像和模型标识', async () => {
  requests.length = 0
  responseData = { result_id: 'result-1', status: 'PROCESSING' }

  assert.deepEqual(
    await identificationResults.createIdentificationResult({ image_id: 1, model_id: 10 }),
    responseData,
  )
  assert.equal(requests[0].url, '/identification-results')
  assert.equal(requests[0].method, 'post')
  assert.deepEqual(JSON.parse(requests[0].data), { image_id: 1, model_id: 10 })
  assert.equal(requests[0].silentError, true)
})

test('通过稳定结果标识读取识别状态', async () => {
  requests.length = 0
  responseData = {
    result_id: 'result-1',
    status: 'SUCCEEDED',
    failure_detail: null,
  }

  assert.deepEqual(
    await identificationResults.getIdentificationResult('result-1'),
    responseData,
  )
  assert.equal(requests[0].url, '/identification-results/result-1')
  assert.equal(requests[0].method, 'get')
  assert.equal(requests[0].silentError, true)
})

test('带编号的识别提交、查询和重试只接受可核对的原回执', async () => {
  const requestId = 'b7bfbc0c-9798-4a03-a38b-7df9d2e25ad0'
  const resultId = 'result-1'
  const current = {
    request_id: requestId, result_id: resultId, status: 'PROCESSING',
    task_id: 11, attempt_no: 2, current_attempt_no: 2,
    latest_request_id: requestId, latest_result_id: resultId,
    updated_at: '2026-12-30T07:00:00Z',
    source_image_id: 1, source_model_id: 10, image_content_version: 'a'.repeat(32),
    image_content_sha256: 'b'.repeat(64),
  }
  const { createIdentificationResult, getIdentificationRequest, getIdentificationResult, retryIdentificationResult } = identificationResults
  responseData = { ...current, request_id: null }
  await assert.rejects(createIdentificationResult({ request_id: requestId, image_id: 1, model_id: 10 }), { code: 'ERR_BAD_RESPONSE' })
  responseData = { ...current, status: undefined }
  await assert.rejects(getIdentificationRequest(requestId), { code: 'ERR_BAD_RESPONSE' })
  responseData = { ...current, status: 'QUEUED' }
  await assert.rejects(getIdentificationResult(resultId), { code: 'ERR_BAD_RESPONSE' })
  responseData = { ...current, attempt_no: undefined }
  await assert.rejects(retryIdentificationResult(resultId, { request_id: requestId, task_id: 11, attempt_no: 1 }), { code: 'ERR_BAD_RESPONSE' })
  responseData = { ...current, task_id: 12 }
  await assert.rejects(retryIdentificationResult(resultId, { request_id: requestId, task_id: 11, attempt_no: 1 }), { code: 'ERR_BAD_RESPONSE' })
  responseData = { ...current, current_attempt_no: 3, latest_request_id: null }
  await assert.rejects(getIdentificationRequest(requestId), { code: 'ERR_BAD_RESPONSE' })
  responseData = { ...current, image_content_version: 'invalid' }
  await assert.rejects(getIdentificationRequest(requestId), { code: 'ERR_BAD_RESPONSE' })
  responseData = current
  assert.deepEqual(await getIdentificationRequest(requestId), current)
})

test('按当前视图和类别读取识别结果色块', async () => {
  requests.length = 0
  responseData = pngFile

  const image = await identificationResults.renderIdentificationResult('result-1', {
    bbox: '100,30,102,31',
    width: 1024,
    height: 512,
    srs: 'EPSG:4326',
    classes: [1, 3],
  })

  assert.equal(image, responseData)
  assert.equal(requests[0].url, '/identification-results/result-1/render')
  assert.equal(requests[0].method, 'get')
  assert.equal(requests[0].responseType, 'blob')
  assert.equal(requests[0].silentError, true)
  assert.equal(requests[0].params.get('bbox'), '100,30,102,31')
  assert.equal(requests[0].params.get('width'), '1024')
  assert.equal(requests[0].params.get('height'), '512')
  assert.equal(requests[0].params.get('srs'), 'EPSG:4326')
  assert.deepEqual(requests[0].params.getAll('classes'), ['1', '3'])
})

test('按稳定结果标识单独计算面积', async () => {
  requests.length = 0
  responseData = {
    result_id: 'result-1',
    identity_sha256: 'a'.repeat(64),
    area_status: 'SUCCEEDED',
    class_area_m2: [1, 2, 3, 4, 5, 6],
    area_completed_at: '2026-09-08T00:00:00Z',
    area_failure_detail: null,
  }

  assert.deepEqual(
    await identificationResults.calculateIdentificationResultAreas(
      'result-1',
      'a'.repeat(64),
    ),
    responseData,
  )
  assert.equal(requests[0].url, '/identification-results/result-1/areas')
  assert.equal(requests[0].method, 'post')
  assert.deepEqual(requests[0].params, { identity_sha256: 'a'.repeat(64) })
  assert.equal(requests[0].timeout, 300000)
  assert.equal(requests[0].silentError, true)
})

test('分页读取识别历史并按保存结果标识读取详情', async () => {
  requests.length = 0
  responseData = { items: [], total: 0, page: 2, page_size: 20 }

  assert.deepEqual(
    await identificationResults.listIdentificationHistory(2, 20),
    responseData,
  )
  assert.equal(requests[0].url, '/identification-results/history')
  assert.equal(requests[0].method, 'get')
  assert.deepEqual(requests[0].params, { page: 2, page_size: 20 })
  assert.equal(requests[0].silentError, true)

  responseData = { result_id: 'result-1', status: 'SUCCEEDED' }
  assert.deepEqual(
    await identificationResults.getIdentificationHistory('result-1'),
    responseData,
  )
  assert.equal(requests[1].url, '/identification-results/history/result-1')
  assert.equal(requests[1].method, 'get')
  assert.equal(requests[1].silentError, true)
})


test('变化任务提交与查询使用原请求编号、短提交超时和静默错误', async () => {
  requests.length = 0
  const payload = {
    request_id: '90f0bdba-6b7e-4a45-a078-dce12340f6d2',
    before_image_id: 1,
    after_image_id: 2,
    model_id: 10,
  }
  responseData = {
    request_id: payload.request_id, status: 'PROCESSING',
    inputs: { before_image_id: 1, after_image_id: 2, model_id: 10 },
    periods: { before: { status: 'PENDING' }, after: { status: 'PENDING' } },
  }

  const receipt = await changeResults.createChangeResult(payload)
  assert.equal(receipt.request_id, payload.request_id)
  assert.equal(receipt.status, 'PROCESSING')
  assert.equal(requests[0].url, '/change-results')
  assert.equal(requests[0].method, 'post')
  assert.deepEqual(JSON.parse(requests[0].data), payload)
  assert.equal(requests[0].timeout, 15000)
  assert.equal(requests[0].silentError, true)

  await changeResults.getChangeResult(payload.request_id)
  assert.equal(requests[1].url, `/change-results/${payload.request_id}`)
  assert.equal(requests[1].method, 'get')
  assert.equal(requests[1].silentError, true)

  await changeResults.retryChangeResult(payload.request_id, {
    request_id: '16328ca2-acde-4f57-a8f5-201cbeec84f1',
  })
  assert.equal(requests[2].url, `/change-results/${payload.request_id}/retry`)
  assert.equal(requests[2].method, 'post')
  assert.equal(requests[2].timeout, 15000)
  assert.equal(requests[2].silentError, true)
})

test('统一变化历史按模式分页，旧分类详情仍按稳定结果主键读取', async () => {
  requests.length = 0
  responseData = { items: [], total: 0, page: 3, page_size: 20 }

  assert.deepEqual(await changeResults.listChangeHistory(3, 20, 'binary'), responseData)
  assert.equal(requests[0].url, '/change-results/history/unified')
  assert.equal(requests[0].method, 'get')
  assert.deepEqual(requests[0].params, { page: 3, page_size: 20, mode: 'binary' })
  assert.equal(requests[0].silentError, true)

  responseData = { result_id: 41, status: 'SUCCEEDED' }
  assert.deepEqual(await changeResults.getChangeHistory(41), responseData)
  assert.equal(requests[1].url, '/change-results/history/41')
  assert.equal(requests[1].method, 'get')
  assert.equal(requests[1].silentError, true)
})

test('变化结果 artifact 和下载压缩包使用当前页与历史页路由', async () => {
  requests.length = 0
  responseData = pngFile
  await changeResults.getChangeResultArtifact('90f0bdba-6b7e-4a45-a078-dce12340f6d2', 'visualization.png')
  responseData = new Blob(['{"classes":[],"transitions":[]}'], { type: 'application/json' })
  await changeResults.getChangeHistoryArtifact(41, 'legend.json')
  responseData = zipFile()
  await changeResults.getChangeResultDownloadZip('90f0bdba-6b7e-4a45-a078-dce12340f6d2')
  await changeResults.getChangeHistoryDownloadZip(41)

  assert.deepEqual(requests.map(request => request.url), [
    '/change-results/90f0bdba-6b7e-4a45-a078-dce12340f6d2/artifacts/visualization.png',
    '/change-results/history/41/artifacts/legend.json',
    '/change-results/90f0bdba-6b7e-4a45-a078-dce12340f6d2/download.zip',
    '/change-results/history/41/download.zip',
  ])
  assert.ok(requests.every(request => request.responseType === 'blob'))
  assert.ok(requests.every(request => request.silentError === true))
})
