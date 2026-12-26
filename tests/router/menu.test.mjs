import assert from 'node:assert/strict'
import test from 'node:test'
import { createTestServer } from '../support/vite.mjs'
import { createTestRouter } from '../support/router.mjs'

test('两种身份的侧栏均隐藏未开放的统计入口，其余菜单保留原样', async context => {
  const server = await createTestServer({
    plugins: [{
      name: 'menu-test-views',
      load(id) {
        if (id.endsWith('.vue')) return 'export default {}'
      },
    }],
  })
  context.after(() => server.close())
  const { default: layout } = await server.ssrLoadModule('/src/router/modules/layout.ts')
  const { buildSidebarMenu } = await server.ssrLoadModule('/src/router/menu.ts')

  function entry({ index, title, icon, children }) {
    const result = { index, title }
    if (icon) result.icon = icon.name
    if (children) result.children = children.map(entry)
    return result
  }

  const common = [
    { index: '/database', title: '遥感影像数据管理', icon: 'DataAnalysis' },
    { index: '/modelDatabase', title: '模型仓库', icon: 'View' },
    {
      index: '/changeDetection', title: '遥感影像分析模块', icon: 'View',
      children: [
        { index: '/changeDetection/compare', title: '影像比对' },
        { index: '/changeDetection/identification', title: '地物识别' },
        {
          index: '/changeDetection/change-modes', title: '变化检测',
          children: [
            { index: '/changeDetection/change', title: '地物分类对比' },
            { index: '/changeDetection/binary-change', title: '二值变化检测' },
          ],
        },
      ],
    },
  ]
  assert.deepEqual(buildSidebarMenu([layout], false).map(entry), common)
  assert.deepEqual(buildSidebarMenu([layout], true).map(entry), [
    ...common,
    { index: '/userManagement', title: '用户管理', icon: 'UserFilled' },
  ])

  const statistic = createTestRouter([layout]).resolve('/statistic')
  assert.equal(statistic.name, 'Statistic')
  assert.equal(statistic.meta.title, '检测结果分析')
  assert.ok(statistic.matched.every(record => !record.meta.requiresAdmin && !record.meta.public))
})
