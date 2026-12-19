# #33 面积偏好与报告单位验收记录

[前端 #33](https://github.com/arthuryin1314/change_detection/issues/33) 对应 [Spec #17 V1.1](https://github.com/arthuryin1314/change_detection/issues/17) 的 T04、T10-01、T10-02、T10-04、T10-05 和 AC07。前端基准为 `2808253`。

**二值 PDF 的多单位联调未通过。** 2026-12-18 实测后端 `6d16de76` 忽略二值报告的 `unit`，始终以公顷输出。传入非法单位仍返回 HTTP 200。[后端 #52](https://github.com/arthuryin1314/change_detection/issues/52) 尚未交付约定样例，交付后需再次核对二值 PDF 正文单位、数值和非法参数响应。

## 自动检查

在前端仓库根目录使用 Node.js 24.13.1 和 npm 11.16.0。

```powershell
npm test -- tests/user/areaPreferences.test.mjs tests/change/binaryChangePage.test.mjs tests/change/changeHistoryModelAvailability.test.mjs tests/change/changePageErrors.test.mjs tests/change/changeSession.test.mjs tests/change/changeReport.test.mjs tests/history/resultHistorySession.test.mjs tests/history/useResultHistoryPage.test.mjs tests/utils/areaUnits.test.mjs
npm.cmd run type-check
npm.cmd run check
git diff --check
```

`npm.cmd run check` 退出码为 0。431 项测试全部通过，0 失败、0 取消、0 跳过，测试耗时约 288 秒。Vue 和 TypeScript 类型检查、Oxlint、ESLint 与生产构建均通过。Vite 提示部分压缩后的分块超过 500 kB。

统一检查运行期间，审查发现启用 Node Web Storage 时重复执行页面测试会沿用其他用例的偏好或待恢复任务。仅调整了测试存储隔离，未改动产品代码。修正后重跑上述九个专项文件，116 项全部通过。另用以下命令复用触发失败的同一个临时存储文件，57 项全部通过。

```powershell
# 将 $storageFile 设为同一个临时 SQLite 文件路径，连续运行以验证隔离。
node --experimental-webstorage --localstorage-file="$storageFile" --import jiti/register --test --test-concurrency=1 tests/change/binaryChangePage.test.mjs tests/change/changePageErrors.test.mjs tests/change/changeHistoryModelAvailability.test.mjs
```

| 用例 | 验证内容 |
| --- | --- |
| [账号偏好](../tests/user/areaPreferences.test.mjs) | 未登录、新账号、换号、退出重登、刷新恢复、无效旧值回到公顷 |
| [分类对比](../tests/change/changePageErrors.test.mjs)和[面积换算](../tests/utils/areaUnits.test.mjs) | 两期和矩阵即时换算，平方米最多两位小数，公顷、平方公里最多四位小数，切换不增加请求 |
| [识别和变化历史](../tests/change/changeHistoryModelAvailability.test.mjs) | 跨页面共享，二值小面积显示为 `<0.01 平方米` 或 `<0.0001 平方公里`，切换后重开分类报告 |
| [二值当前页](../tests/change/binaryChangePage.test.mjs)和[报告生命周期](../tests/change/changeReport.test.mjs) | 零值、三种单位、重开与下载、取消旧请求、释放临时 URL、缺件提示 |

## 真实前后端联调

Playwright 驱动无头 Chrome 159.0.8154.59，通过 Vite 生产构建的登录表单访问 FastAPI。后端用 `scripts/model_worker_acceptance.py` 创建隔离 PostgreSQL 15.13 / PostGIS 数据库，登记 #75 二值样例和 #77 分类样例。页面提交分类对比和二值检测，复用已保存的单期分类和二值成果。未模拟接口，未使用业务库、业务影像或执行 GPU 推理。

1. 账号 A 在分类对比选择前后期和模型，点击「开始检测」。依次使用公顷、平方米和平方公里，核对两期、6 × 6 矩阵和转移统计。进入变化历史，打开同一记录，切换单位并重新预览。
2. 在识别历史把单位改为平方米，刷新后林地仍显示 3,402.72 平方米。识别主页面没有新增面积面板。在二值当前页切换三种单位，变化占比保持 8%。历史详情从公顷切换到平方米，再打开零变化样例，变化面积显示为 0 平方米。
3. 退出后登录账号 B，首次显示公顷，改为平方公里。依次重新登录 A、B，分别恢复平方米和平方公里。两个账号在同一浏览器中操作。

| 项目 | 公顷 | 平方米 | 平方公里 |
| --- | ---: | ---: | ---: |
| 分类共同有效面积，页面和 PDF | 0.3403 | 3,402.72 | 0.0034 |
| 二值变化面积，页面 | 8 | 80,000 | 0.08 |
| 二值共同有效面积，页面 | 100 | 1,000,000 | 1 |
| 二值 PDF 实际变化面积 | 8 公顷 | 8 公顷 | 8 公顷 |

同一轮浏览器操作只在点击两次「开始检测」时分别提交分类和二值请求。切换单位、预览和下载均未提交新任务。隔离库中推理作业始终为 5 条，分类原始平方米数组和已保存矩阵保持一致，原始样例及分类、二值栅格的合并 SHA256 未变。

### 报告接口与异常恢复

| GET 请求 | 三种显式单位 | 省略单位 | 非法值 `invalid` | 另一账号访问 |
| --- | --- | --- | --- | --- |
| `/api/change-results/history/{result_id}/report.pdf` | 200，正文随单位变化 | 200，公顷 | 422 | 404 |
| `/api/binary-change-tasks/{task_id}/result/report.pdf` | 200，正文始终为公顷 | 200，公顷 | 200，公顷 | 404 |

两类报告都验证了当前与历史入口的 `unit` 查询参数。每类各成功下载 5 份，包含当前页三种单位、历史页和缺件恢复后的重试。逐份比较 HTTP 响应、预览 Blob 和实际下载文件的 SHA256，三者一致，导出未二次请求。关闭预览后对应 URL 已释放。用 pypdf 读取正文核对单位和数值。

暂时移走隔离样例的前期原图，两类报告均返回 409。分类页面显示「报告所需资源缺失（第一期原始影像）」，二值页面显示「前期原图缺失、已变更或不可读取，无法生成报告」。还原文件后点击「重试」，均成功预览和下载。

验收脚本 `stop` 和 `check` 已确认临时数据库、资产、凭据和 Worker 资源清理完成，前后端临时端口均已释放。
