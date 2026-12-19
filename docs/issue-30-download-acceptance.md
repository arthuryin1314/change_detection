# #30 下载保存与错误解析验收

[工单 #30](https://github.com/arthuryin1314/change_detection/issues/30) 对应 [Spec #17](https://github.com/arthuryin1314/change_detection/issues/17) 的 US38、AC04、AC07 和 T08-10 至 T08-14。前端基准为 `ae7899b`。

| 验收项 | 专项用例 |
| --- | --- |
| T08-10 文件保存和预览生命周期 | [分类结果](../tests/change/changeResultVisualization.test.mjs)验证当前和历史的单文件与 ZIP 来源、标识和文件名。[二值结果](../tests/change/binaryChangePage.test.mjs)验证栅格、矢量和 PDF 的文件名与内容。[报告预览](../tests/change/changeReport.test.mjs)验证关闭前预览仍可读，临时下载地址回收，关闭后回收预览地址。 |
| T08-11 Blob、代理及网络错误 | [分类对比](../tests/change/changePageErrors.test.mjs)覆盖 HTML 502、断网、超时和主动取消。[分类结果](../tests/change/changeResultVisualization.test.mjs)覆盖 JSON Blob 权限提示和缺图例时 ZIP 失败提示。 |
| T08-12 报告缺失资源 | [报告预览](../tests/change/changeReport.test.mjs)核对第一期面积统计和第二期原始影像的公开提示。[历史矢量导出](../tests/change/changeHistoryModelAvailability.test.mjs)验证 JSON Blob 的具体业务原因和重试。 |
| T08-13 通知归属和取消 | [会话失效](../tests/auth/authExpiry.test.mjs)覆盖并发 Blob 401 只提示和跳转一次，以及旧账号的 401 不影响新账号。[分类历史](../tests/change/changeHistoryModelAvailability.test.mjs)验证关闭报告时立即取消请求，迟到的失败不显示。 |
| T08-14 共享报告预览 | [分类历史、二值历史](../tests/change/changeHistoryModelAvailability.test.mjs)和[当前二值结果](../tests/change/binaryChangePage.test.mjs)通过页面入口预览或保存 PDF。已核对分类对比页的报告入口接入共享组件。浏览器独立挂载共享预览组件测试分类报告。 |

在前端仓库根目录运行以下命令。

```powershell
node --import jiti/register --test --test-concurrency=1 tests/auth/authExpiry.test.mjs tests/change/changeReport.test.mjs tests/change/changeResultVisualization.test.mjs tests/change/changePageErrors.test.mjs tests/change/binaryChangePage.test.mjs tests/change/changeHistoryModelAvailability.test.mjs
node --import jiti/register --test tests/identification/identificationHistoryRender.test.mjs
npm.cmd run check
```

2026-12-18 在 Windows、Node.js 24.13.1、npm 11.16.0 上执行。专项测试 67 项通过，0 失败、0 跳过。

首轮统一检查发现识别历史的测试环境将新增共享模块解析为虚拟模块，导致该测试文件无法加载。将测试改为加载实际的下载和错误解析模块后，原有 9 项识别历史用例通过，0 失败、0 跳过。

复跑统一检查退出码为 0。全量测试通过 409 项，0 失败、0 跳过，耗时约 275 秒。Vue 和 TypeScript 类型检查、Oxlint、ESLint、Vite 生产构建均通过。Vite 提示部分构建分块超过 500 kB。

切换导航后，处于缓存中且结果仍有效的地物识别页可以继续已发起的矢量导出。替换结果、卸载组件或会话失效时，页面丢弃旧下载的结果和迟到错误。

## 浏览器复核（模拟接口）

使用 Playwright 和无头 Chrome 159.0.8154.59，经本机 Vite 验收页加载实际的 Vue 组件、Element Plus、Pinia、OpenLayers 和 Axios。通过 HTTP 边界提供模拟响应。未连接业务后端，未验证文件生成算法或样例 TIFF 的空间元数据。

- 实际保存 13 份文件，文件名和内容与模拟响应一致。当前和历史各保存 PNG、图例 JSON、GeoTIFF、ZIP，缺图例时另存 PNG。通过共享预览组件保存平方公里单位的分类 PDF，从二值结果保存 GeoTIFF、矢量 ZIP 和 PDF。当前结果按 `request_id` 取文件，历史结果按 `result_id` 取文件。
- 下载后地图的三个图像地址仍可读取。PDF 直接保存预览生成的内容，只请求一次。关闭预览后释放 PDF 预览地址，卸载后检查无残留 Blob 地址。
- 修复前复现历史 ZIP 403 的英文状态提示，以及缺图例时 ZIP 失败提示不可见。修复后分别显示一次公开原因，403 不触发退出。PDF 409 清楚列明缺第二期原始影像和第一期面积统计，可以重试。
- 切换组件中止 ZIP 请求时无错误提示。分类 PDF 生成中按 Esc，浏览器中止请求，迟到的模拟 401 无提示且保留会话。矢量 HTML 502、网络断开和 504 显示各自的可读提示，有效会话收到 401 时只出现一次登录失效提示。

## 审查后复核

通过[矢量导出用例](../tests/change/changePageErrors.test.mjs)复现了 JSON 502 代理响应回显内部路径。修复后，HTML 502、缺少 `code` 的 JSON 502、`code` 与 HTTP 状态不一致的 JSON 502 均显示服务暂时不可用。符合后端契约的 JSON 503 继续显示公开消息。原有超时提示和 4xx 业务说明的回归用例也通过。

复跑了六个认证和变化专项文件，以及识别历史、识别页和识别接口三个测试文件。97 项测试通过，0 失败、0 跳过。`npm.cmd run type-check` 和 `npm.cmd run lint` 均退出 0。相对 `ae7899b` 新增的 `.ts`、`.vue` 和 `.mjs` 行均不超过 100 个字符。

```powershell
node --import jiti/register --test --test-concurrency=1 `
  tests/auth/authExpiry.test.mjs tests/change/changeReport.test.mjs `
  tests/change/changeResultVisualization.test.mjs tests/change/changePageErrors.test.mjs `
  tests/change/binaryChangePage.test.mjs tests/change/changeHistoryModelAvailability.test.mjs `
  tests/identification/identificationHistoryRender.test.mjs `
  tests/identification/identificationPage.test.mjs tests/identification/identificationResults.test.mjs
npm.cmd run type-check
npm.cmd run lint
```

在修复提交 `6504e3c` 对应的代码上再次运行 `npm.cmd run check`，退出码为 0。全量测试通过 412 项，0 失败、0 跳过，测试用时约 281 秒。Vue 和 TypeScript 类型检查、Oxlint、ESLint 及 Vite 生产构建均通过。Vite 仍提示部分分块压缩后超过 500 kB。

上面的 Chrome 复核在审查修正前执行。修正后的代理错误和后端公开消息由组件测试验证，未重复执行浏览器下载。
