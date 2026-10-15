import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const server = await createServer({
  configFile: false, optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true },
})
const visualization = await server.ssrLoadModule('/src/views/change/components/changeResultVisualization.ts')

after(async () => { await server.close() })

test('legacy matrix result is explicitly reported as lacking multi-value transition data', () => {
  const result = { matrix_m2: Array.from({ length: 6 }, () => Array(6).fill(1)) }
  assert.equal(visualization.hasTransitionSnapshot(result), false)
  assert.equal(visualization.legacyTransitionMessage(result), '该历史结果仅保存旧版变化矩阵，暂无多值转移结果')
})

test('transition entries contain only actual directed transitions and preserve backend counts', () => {
  const result = {
    classes: [{ id: 0, name: '水体' }, { id: 1, name: '林地' }, { id: 2, name: '道路' }, { id: 3, name: '农田' }, { id: 4, name: '建筑' }, { id: 5, name: '裸地' }],
    transition: {
      transition_pixel_counts: [4, 2, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, ...Array(24).fill(0)],
      transition_area_m2: [40, 20, 0, 0, 0, 0, 10, 0, 0, 0, 0, 0, ...Array(24).fill(0)],
      unchanged_pixel_count: 4,
      unchanged_area_m2: 40,
      nodata_pixel_count: 3,
      nodata_area_m2: 30,
    },
  }
  const entries = visualization.buildTransitionEntries(result, [
    { code: 1, color: '#123456', before: { id: 0, name: '水体' }, after: { id: 1, name: '林地' } },
    { code: 6, color: '#654321', before: { id: 1, name: '林地' }, after: { id: 0, name: '水体' } },
  ])
  assert.deepEqual(entries.map(item => [item.code, item.before.name, item.after.name, item.pixelCount]), [
    [1, '水体', '林地', 2],
    [6, '林地', '水体', 1],
  ])
  assert.equal(visualization.transitionTotals(result).unchangedPixelCount, 4)
})

test('transition entries require the persisted legend instead of inventing colors', () => {
  const result = {
    classes: [{ id: 0, name: '水体' }, { id: 1, name: '林地' }, { id: 2, name: '道路' }, { id: 3, name: '农田' }, { id: 4, name: '建筑' }, { id: 5, name: '裸地' }],
    transition: {
      transition_pixel_counts: [0, 2, 0, 0, 0, 0, ...Array(30).fill(0)],
      transition_area_m2: [0, 20, 0, 0, 0, 0, ...Array(30).fill(0)],
    },
  }

  assert.deepEqual(visualization.buildTransitionEntries(result, null), [])
})
