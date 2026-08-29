import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { createServer } from 'vite'

const requests = []
let responseData

globalThis.__imageCatalogRequest = async (config) => {
  requests.push(config)
  return { data: responseData }
}

const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true },
  plugins: [{
    name: 'image-catalog-request-adapter',
    enforce: 'pre',
    resolveId(id) {
      if (id === '@/utils/request') return '\0image-catalog-request-adapter'
    },
    load(id) {
      if (id === '\0image-catalog-request-adapter') {
        return 'export default config => globalThis.__imageCatalogRequest(config)'
      }
    },
  }],
})

const { getImageDetails, queryImages } = await server.ssrLoadModule('/src/api/images.ts')

after(async () => {
  await server.close()
  delete globalThis.__imageCatalogRequest
})

test('queryImages normalizes the current paginated list response', async () => {
  requests.length = 0
  responseData = {
    code: 200,
    message: '获取成功',
    data: {
      items: [{ id: 1, image_name: '杭州影像' }],
      total: 21,
      page: 2,
      page_size: 10,
      total_pages: 3,
    },
  }

  const page = await queryImages({ page: 2, pageSize: 10 })

  assert.deepEqual(requests, [{
    url: '/images/list',
    method: 'get',
    params: { page: 2, pageSize: 10 },
  }])
  assert.deepEqual(page, {
    items: [{ id: 1, image_name: '杭州影像' }],
    total: 21,
    page: 2,
    pageSize: 10,
    totalPages: 3,
  })
})

test('queryImages searches by a trimmed keyword and paginates the result locally', async () => {
  requests.length = 0
  responseData = {
    code: 200,
    message: '搜索成功',
    data: [
      { id: 1, image_name: '影像 1' },
      { id: 2, image_name: '影像 2' },
      { id: 3, image_name: '影像 3' },
    ],
  }

  const page = await queryImages({ page: 2, pageSize: 2, keyword: '  影像  ' })

  assert.deepEqual(requests, [{
    url: '/images/search',
    method: 'get',
    params: { q: '影像' },
  }])
  assert.deepEqual(page, {
    items: [{ id: 3, image_name: '影像 3' }],
    total: 3,
    page: 2,
    pageSize: 2,
    totalPages: 2,
  })
})

test(
  'queryImages treats a blank keyword as a list query and paginates a legacy bare array',
  async () => {
    requests.length = 0
    responseData = [
      { id: 1, image_name: '历史影像 1' },
      { id: 2, image_name: '历史影像 2' },
      { id: 3, image_name: '历史影像 3' },
    ]

    const page = await queryImages({ page: 2, pageSize: 2, keyword: '   ' })

    assert.deepEqual(requests, [{
      url: '/images/list',
      method: 'get',
      params: { page: 2, pageSize: 2 },
    }])
    assert.deepEqual(page, {
      items: [{ id: 3, image_name: '历史影像 3' }],
      total: 3,
      page: 2,
      pageSize: 2,
      totalPages: 2,
    })
  },
)

test('getImageDetails unwraps the current response envelope', async () => {
  requests.length = 0
  responseData = {
    code: 200,
    message: '获取成功',
    data: { id: 7, image_name: '详情影像' },
  }

  const image = await getImageDetails(7)

  assert.deepEqual(requests, [{ url: '/images/7', method: 'get' }])
  assert.deepEqual(image, { id: 7, image_name: '详情影像' })
})

test('getImageDetails accepts a legacy bare image record', async () => {
  requests.length = 0
  responseData = { id: 8, image_name: '历史详情影像' }

  const image = await getImageDetails(8)

  assert.deepEqual(image, { id: 8, image_name: '历史详情影像' })
})

test('queryImages safely derives invalid pagination metadata', async () => {
  responseData = {
    code: 200,
    message: '获取成功',
    data: {
      items: [{ id: 9, image_name: '缺少分页元数据' }],
      total: 'invalid',
      page: 'invalid',
      page_size: 0,
    },
  }

  assert.deepEqual(await queryImages({ page: 2, pageSize: 10 }), {
    items: [{ id: 9, image_name: '缺少分页元数据' }],
    total: 1,
    page: 2,
    pageSize: 10,
    totalPages: 1,
  })
})
