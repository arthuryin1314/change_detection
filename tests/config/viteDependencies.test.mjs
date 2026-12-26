import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build, optimizeDeps, resolveConfig } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))

test('登录页就绪时已加载影像目录首屏的组件和样式', async () => {
  const { output } = await build({
    root,
    logLevel: 'silent',
    build: { write: false, manifest: true, reportCompressedSize: false },
  })
  const manifest = JSON.parse(output.find(asset => asset.fileName === '.vite/manifest.json').source)
  const files = new Map(output.map(asset => [asset.fileName, asset.source]))
  const loginChunks = new Set()
  collectChunks('index.html', loginChunks)
  const loginRoute = 'src/views/auth/login/index.vue'
  if (manifest[loginRoute]) collectChunks(loginRoute, loginChunks)
  const loginFiles = new Set([...loginChunks].map(chunk => manifest[chunk].file))
  const loginModules = output.filter(chunk => chunk.type === 'chunk' && loginFiles.has(chunk.fileName))
    .flatMap(chunk => chunk.moduleIds)

  for (const component of [
    'src/views/layout/index.vue',
    'src/views/image/index.vue',
    'src/views/image/components/ImageCatalog.vue',
    'src/views/image/components/ImageFormDialog.vue',
    'src/components/image/ImagePreviewDialog.vue',
  ]) {
    assert.ok(loginModules.some(id => id.endsWith(`/${component}`) || id.includes(`/${component}?vue&type=script`)),
      `登录页就绪时缺少 ${component}`)
  }

  const loginStyles = new Set([...loginChunks].flatMap(chunk => manifest[chunk].css ?? []))
  for (const selector of ['.el-overlay{', '.el-table{', '.el-loading-mask{']) {
    assert.equal([...loginStyles].filter(file => files.get(file).includes(selector)).length, 1,
      `入口样式应加载一次 ${selector}`)
  }

  function collectChunks(chunk, seen) {
    if (seen.has(chunk)) return
    seen.add(chunk)
    for (const dependency of manifest[chunk].imports ?? []) collectChunks(dependency, seen)
  }
})

test('冷启动时已预处理懒加载页面的 Element Plus 组件入口', async () => {
  const temporaryRoot = tmpdir()
  const cacheDir = await mkdtemp(join(temporaryRoot, 'change-detection-vite-'))
  try {
    const config = await resolveConfig({ root, cacheDir, logLevel: 'silent' }, 'serve')
    const metadata = await optimizeDeps(config, true)

    assert.ok(metadata.optimized['element-plus/es'], '启动时未预处理 element-plus/es')
  } finally {
    assert.equal(dirname(cacheDir), temporaryRoot)
    await rm(cacheDir, { recursive: true, force: true })
  }
})
