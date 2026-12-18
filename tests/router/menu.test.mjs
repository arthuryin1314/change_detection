import assert from 'node:assert/strict'
import test from 'node:test'
import { createTestServer } from '../support/vite.mjs'

test('T03-13 两种身份的菜单路径、标题、图标、顺序和分组与原侧栏一致', async context => {
  const server = await createTestServer()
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
    { index: '/statistic', title: '变化检测结果统计分析', icon: 'PieChart' },
  ]
  assert.deepEqual(buildSidebarMenu([layout], false).map(entry), common)
  assert.deepEqual(buildSidebarMenu([layout], true).map(entry), [
    ...common,
    { index: '/userManagement', title: '用户管理', icon: 'UserFilled' },
  ])
})
