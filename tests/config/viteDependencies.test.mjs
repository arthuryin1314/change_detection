import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { build, optimizeDeps, resolveConfig } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))

test('登录进入影像目录时复用入口已加载的组件样式', async () => {
  const { output } = await build({
    root,
    logLevel: 'silent',
    build: { write: false, manifest: true, reportCompressedSize: false },
  })
  const manifest = JSON.parse(output.find(asset => asset.fileName === '.vite/manifest.json').source)
  const files = new Map(output.map(asset => [asset.fileName, asset.source]))

  const loginStyles = collectStyles('src/views/auth/login/index.vue')
  const landingStyles = collectStyles('src/views/layout/index.vue')
  for (const path of collectStyles('src/views/image/index.vue')) landingStyles.add(path)

  for (const selector of ['.el-overlay{', '.el-table{', '.el-loading-mask{']) {
    assert.ok([...loginStyles].some(file => files.get(file).includes(selector)), `入口样式缺少 ${selector}`)
    assert.ok([...landingStyles].filter(file => !loginStyles.has(file))
      .every(file => !files.get(file).includes(selector)), `进入目录时重复加载 ${selector}`)
  }

  function collectStyles(route, seen = new Set(), styles = new Set()) {
    if (seen.has(route)) return styles
    seen.add(route)
    const chunk = manifest[route]
    for (const file of chunk.css ?? []) styles.add(file)
    for (const dependency of chunk.imports ?? []) collectStyles(dependency, seen, styles)
    return styles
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
