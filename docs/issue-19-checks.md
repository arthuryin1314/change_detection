# #19 前端统一检查入口验收记录

- 验证环境为 Windows、Node.js `v24.13.1`、npm `11.16.0`，使用当前前端仓库已安装的依赖。
- 对照基准为 `e68c832b3030003c9907d47f7867c4374cb7f88f`。原有定向 npm 脚本显式列出 13 个测试文件，仓库有 28 个 `tests/*.test.mjs` 基线文件。
- 基准上的 `vue-tsc --noEmit`、`oxlint .`、`eslint .` 均实测退出 `0`。

## 执行结果

| 输入 | 预期 | 实测 |
| --- | --- | --- |
| 基准上加入一个临时嵌套测试，再运行 `npm test` 和 `npm run check` | 复现缺少统一入口 | 两条命令分别报脚本缺失，均退出 `1`。 |
| 前端仓库执行 `npm run check` | 四项检查完成，全部成功时退出 `0` | 测试、类型检查、两项 Lint 及生产构建均通过，总退出码为 `0`。Vite 提示有压缩后大于 500 kB 的分块，仍完成构建。`auto-imports.d.ts` 和 `components.d.ts` 无内容改动。 |
| `npm run type-check -- --listFilesOnly` | 加载应用的 TypeScript 和 Vue 文件 | 退出 `0`，文件列表包含 `src/main.ts`、`src/App.vue` 和 `src/views/change/components/ChangeResultVisualization.vue`。 |
| 隔离项目新增 `tests/deep/nested/discovery.test.mjs`，执行 `npm test` | 递归发现新文件 | 该文件的 1 项测试通过，退出 `0`。 |
| 在隔离项目保留同一测试文件，将 `assert.equal(1, 1)` 改为 `assert.equal(1, 2)`，执行 `npm run check` | 测试失败，后续检查继续执行，最终返回失败 | 1 项断言失败。类型检查、Oxlint、ESLint 和 Vite 构建随后完成，构建成功后仍报告 `test` 退出 `1`，总退出码为 `1`。 |
| 隔离项目的最小 ESLint 配置触发 `no-multi-spaces`，原项目的 `.oxlintrc.json` 触发 `no-const-assign`。分别执行 `npm run check`，其余顶层步骤模拟成功 | 任一 Lint 失败传递到总入口 | 后续构建步骤完成，两次总退出码均为 `1`。 |
| 对可自动修复的 ESLint 样例先通过 `npm run check` 执行 `npm run lint`，再运行 `npm run lint:fix` 和 `npm run lint` | 只读检查保留文件内容，显式修复更新文件内容 | 只读检查报告错误且文件哈希不变。自动修复后文件哈希变化，再次检查通过。 |

隔离项目复用了前端的 npm 入口。故意失败的测试与 Lint 样例已移除。

## 测试文件执行清单

使用 `npm --silent test -- --test-reporter=junit` 获取 Node 测试执行报告，以每条测试记录的 `file` 属性归属到文件，并与 Git 跟踪的基线清单对照。当前基线文件均位于 `tests/`，下表省略这个前缀。

JUnit 命令退出 `0`，覆盖全部 28 个基线文件。296 项通过，0 项失败，0 项跳过，0 个基线文件未运行。

| 文件 | 通过项数 |
| --- | ---: |
| `accountRoles.test.mjs` | 46 |
| `areaUnits.test.mjs` | 2 |
| `authExpiry.test.mjs` | 6 |
| `binaryChangePage.test.mjs` | 5 |
| `changeHistoryModelAvailability.test.mjs` | 17 |
| `changePageErrors.test.mjs` | 7 |
| `changeReport.test.mjs` | 5 |
| `changeResultArtifacts.test.mjs` | 3 |
| `changeResultVisualization.test.mjs` | 8 |
| `changeSession.test.mjs` | 31 |
| `compareMapReset.test.mjs` | 6 |
| `compareSession.test.mjs` | 15 |
| `historyImagePreview.test.mjs` | 3 |
| `historyRoutes.test.mjs` | 3 |
| `identificationHistoryRender.test.mjs` | 8 |
| `identificationPage.test.mjs` | 7 |
| `identificationResults.test.mjs` | 9 |
| `identificationSession.test.mjs` | 38 |
| `imageCatalog.test.mjs` | 8 |
| `imagePreviewDialog.test.mjs` | 6 |
| `imageWorkflow.test.mjs` | 6 |
| `modelCatalogPage.test.mjs` | 29 |
| `openlayers.test.mjs` | 3 |
| `passwordRules.test.mjs` | 6 |
| `resultHistorySession.test.mjs` | 5 |
| `useResultHistoryPage.test.mjs` | 2 |
| `viteDependencies.test.mjs` | 1 |
| `viteProxy.test.mjs` | 11 |
| **合计** | **296** |
