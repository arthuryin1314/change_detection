import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { optimizeDeps, resolveConfig } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))

test('冷启动时已预处理懒加载页面的 Element Plus 样式入口', async () => {
  const temporaryRoot = tmpdir()
  const cacheDir = await mkdtemp(join(temporaryRoot, 'change-detection-vite-'))
  try {
    const config = await resolveConfig({ root, cacheDir, logLevel: 'silent' }, 'serve')
    const metadata = await optimizeDeps(config, true)

    // 这些入口曾在切换识别页和历史页时才被发现，导致依赖失效和整页重载。
    for (const dependency of [
      'element-plus/es',
      'element-plus/es/components/select/style/css',
      'element-plus/es/components/slider/style/css',
      'element-plus/es/components/checkbox-group/style/css',
      'element-plus/es/components/checkbox/style/css',
      'element-plus/es/components/empty/style/css',
    ]) {
      assert.ok(metadata.optimized[dependency], `启动时未预处理 ${dependency}`)
    }
  } finally {
    assert.equal(dirname(cacheDir), temporaryRoot)
    await rm(cacheDir, { recursive: true, force: true })
  }
})
