import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createServer, transformWithEsbuild } from 'vite'
import { parse, compileScript } from '@vue/compiler-sfc'
import { createSSRApp, defineComponent, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { routerKey } from 'vue-router'

const runtime = { view: null }
globalThis.__changeHistoryModelTest = runtime
const server = await createServer({
  configFile: false,
  optimizeDeps: { noDiscovery: true },
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { middlewareMode: true, hmr: false },
  plugins: [{
    name: 'change-history-model-test', enforce: 'pre',
    async load(id) {
      if (id.endsWith('/api/changeResults.ts')) return 'export const getChangeHistory = () => {}; export const listChangeHistory = () => {}'
      if (id.endsWith('/api/images.ts')) return 'export const getImageDetails = () => {}'
      if (id.endsWith('/historyImagePreview.ts')) return 'export const createHistoryImagePreview = () => ({ view: { value: { visible: false, image: null, status: "idle", error: null } }, open() {}, close() {} })'
      if (id.endsWith('/useResultHistoryPage.ts')) return `
        import { computed } from 'vue'
        export const useResultHistoryPage = () => ({
          view: computed(() => globalThis.__changeHistoryModelTest.view), selectedUnit: 'm2',
          session: { setUnit() {}, loadList() {}, refreshDetail() {} },
          openResult() {}, changePage() {}, backToList() {},
        })`
      if (['ChangeReportPreview.vue', 'ChangeResultVisualization.vue', 'ImagePreviewDialog.vue'].some(name => id.endsWith(name))) {
        return 'export default { render() { return null } }'
      }
      if (id.endsWith('.vue')) {
        const { descriptor } = parse(await readFile(id, 'utf8'))
        return (await transformWithEsbuild(
          compileScript(descriptor, { id: 'history-test', inlineTemplate: true }).content,
          id + '.ts', { loader: 'ts' },
        )).code
      }
    },
  }],
})
const { default: Page } = await server.ssrLoadModule('/src/views/changeHistory/index.vue')
test.after(async () => { await server.close(); delete globalThis.__changeHistoryModelTest })

async function render(modelAvailable) {
  const snapshot = {
    source_image_id: 1, source_model_id: 145,
    source: { image: { id: 1, name: '历史影像' }, model: { id: 145, name: '历史模型' } },
    image_content_sha256: 'image-hash', weight_content_sha256: 'weight-hash',
    pipeline_version: 'pipeline-v1', classification_scheme_version: 'scheme-v1',
  }
  const detail = {
    result_id: 178, model_available: modelAvailable, result_status: 'AVAILABLE',
    completed_at: '2026-10-19T02:09:04Z', calculated_at: '2026-10-19T02:09:04Z',
    before: snapshot, after: snapshot, classes: [{ id: 0, name: '耕地' }],
    matrix_m2: [[123]], common_valid_area_m2: 123,
  }
  runtime.view = {
    items: [detail], detail, total: 1, page: 1, pageSize: 20, selectedId: 178,
    listStatus: 'ready', detailStatus: 'ready', listError: null, detailError: null, unit: 'm2',
  }
  const app = createSSRApp(Page)
  app.provide(routerKey, { push() {} })
  const element = defineComponent({ setup(_, { attrs, slots }) {
    return () => h('div', attrs, slots.default ? slots.default() : [])
  } })
  for (const name of ['ElButton', 'ElSelect', 'ElOption', 'ElTag', 'ElAlert', 'ElEmpty', 'ElPagination']) app.component(name, element)
  app.directive('loading', {})
  return renderToString(app)
}

test('旧模型清空后列表和详情提示不可重跑，仍展示历史来源、矩阵和报告入口', async () => {
  const html = await render(false)
  assert.equal((html.match(/原模型不可用/g) || []).length, 2)
  assert.ok(html.includes('不能重新执行'))
  assert.ok(html.includes('历史模型'))
  assert.ok(html.includes('123'))
  assert.ok(html.includes('预览 PDF 报告'))
  assert.ok(html.includes('可查看'))
})

test('模型仍有关联时不误报不可用', async () => {
  const html = await render(true)
  assert.ok(!html.includes('原模型不可用'))
})
