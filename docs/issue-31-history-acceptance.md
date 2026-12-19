# #31 两类历史回归与二值结果不可用交互

[工单 #31](https://github.com/arthuryin1314/change_detection/issues/31) 对应 [Spec #17 V1.1](https://github.com/arthuryin1314/change_detection/issues/17) 的 T03-08 和 T09-01 至 T09-04。前端基准为 `a774189`，实现提交为 `91721c7`。

## 自动化检查

在前端仓库根目录执行，环境为 Windows、Node.js 24.13.1 和 npm 11.16.0。

```powershell
npm.cmd test -- tests/change/changeHistoryModelAvailability.test.mjs `
  tests/change/binaryChangePage.test.mjs tests/history/historyRoutes.test.mjs `
  tests/history/useResultHistoryPage.test.mjs tests/history/resultHistorySession.test.mjs `
  tests/history/historyImagePreview.test.mjs tests/identification/identificationHistoryRender.test.mjs
npm.cmd run type-check
npm.cmd test -- tests/change/changeHistoryModelAvailability.test.mjs
npm.cmd run check
```

七个文件的专项测试通过 54 项，类型检查通过。调整分页样例和代码换行后，再次执行历史页面测试，25 项全部通过。

实现提交对应的 `npm.cmd run check` 退出码为 0。全量测试 419 项通过，0 失败、0 取消、0 跳过，测试耗时约 269 秒。Vue 和 TypeScript 类型检查、Oxlint、ESLint 及 Vite 生产构建均通过。Vite 提示部分分块压缩后超过 500 kB。

| 验收项 | 专项用例 |
| --- | --- |
| T03-08 | [两类历史页面](../tests/change/changeHistoryModelAvailability.test.mjs)覆盖分页、按旧链接直达详情、刷新、返回原页、切换模式和删除后刷新。[历史路由](../tests/history/historyRoutes.test.mjs)和[共享会话](../tests/history/resultHistorySession.test.mjs)覆盖 URL 与迟到响应。 |
| T09-01 | [变化历史列表](../tests/change/changeHistoryModelAvailability.test.mjs)核对全部模式和仅二值模式的“已完成”，打开前没有二值结果请求。分类对比仍显示原状态。 |
| T09-02、T09-03 | 同一页面测试覆盖有效结果、详情缺失、原因不确定、预览单独失败、网络恢复和代理错误。核对提示、加载状态、重新分析跳转和提交次数。[二值页面](../tests/change/binaryChangePage.test.mjs)覆盖有效详情和用户主动提交。 |
| T09-04 | [变化历史页面](../tests/change/changeHistoryModelAvailability.test.mjs)核对列表原始 ID、路由和混合删除中的 `binary:` 前缀、详情请求去前缀、非法 ID 和分类数字旧链接。[识别历史详情](../tests/identification/identificationHistoryRender.test.mjs)覆盖地图渲染和原模型不可用的记录。 |

## 真实前后端联调

2026-12-18 使用 Playwright 和无头 Chrome 159.0.8154.59 打开前端生产构建并通过登录表单登录。Vite 预览服务代理到后端 `6d16de76` 的 FastAPI。通过后端 `scripts/model_worker_acceptance.py` 启动隔离 PostgreSQL/PostGIS 环境，使用 #75 和 #77 合成样例，登记 24 条识别和 23 条二值结果，通过真实分类对比接口生成 21 条变化记录。未模拟接口响应。

- 三类记录分别从第 1 页翻到第 2 页，打开详情，重载浏览器，点击“刷新”和“返回列表”，再用浏览器后退和前进。页面保留对应分页和模式。直接打开分类数字旧链接和带前缀的二值链接均成功。`binary:` 后接无效任务 ID、大写任务 ID、直接将本次含字母的原始二值 ID 用作路由参数、零、负数、十六进制和科学计数法未触发详情请求。
- 混合列表第 2 页有 1 条分类记录和 19 条二值记录，状态分别为“可查看”和“已完成”。仅二值模式首屏 20 条均显示“已完成”。翻页时没有逐条读取结果。有效二值详情能显示预览和 8% 的变化占比。
- 暂时移走隔离栅格，页面提示“二值变化检测结果文件缺失”。写入无效内容后，接口只说明“缺失或损坏”，页面保留此说明。不存在的任务提示“二值变化检测任务不存在”。离线刷新提示检查网络。恢复文件或联网后，刷新同一详情即可重新看到预览。
- 点击“重新分析”进入二值检测页，尚未选择影像和模型时“开始检测”不可用。打开、刷新、返回和跳转均未发送创建二值任务的 POST 请求。
- 选中一条分类对比和一条文件损坏的二值记录，预览和确认均包含两条。确认使用预览凭证，删除后详情关闭，列表从 44 条变为 42 条，重载后仍在第 2 页。地物识别同时选中被引用和可删记录，预览排除 1 条，确认删除 1 条，重载后从 24 条变为 23 条。
- 在详情读取成功、预览请求发出前移走栅格，修复前显示英文 HTTP 409，修复后显示接口的中文“缺失或损坏”提示，页面保留已读统计，并提供“重新分析”入口。还原文件后刷新，预览恢复，“重新分析”按钮随提示消失。修正预览处理后复测了识别与二值翻页、非法链接、缺失、损坏、断网和恢复。混合删除和分类分页在这项修正前验证。

验收脚本的 `check` 确认临时数据库、资产、凭据和 Worker 资源已清理，两个验收端口均已释放。本单只改历史交互，联调覆盖重新分析入口及其提交前状态，未提交新的二值任务。未使用业务库或业务影像，未启动模型推理 Worker，也未验证 GPU 推理。
