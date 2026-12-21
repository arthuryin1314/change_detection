# #32 两期进度展示验收记录

[前端 #32](https://github.com/arthuryin1314/change_detection/issues/32) 对应 [Spec #17 V1.1](https://github.com/arthuryin1314/change_detection/issues/17) 的 T07-09 和 AC03。前端基准为 `3864972`。

## #49 交付后的刷新恢复复验

以前端 `b7e214a` 为修复基准，使用[后端 #49 的接口契约](https://github.com/arthuryin1314/change_dection_backend/blob/0d42c14f9951e786f386bbee7febe6fbf61d646a/evidence/spec-17/classification-progress/README.md)和[脱敏实测响应](https://github.com/arthuryin1314/change_dection_backend/blob/0d42c14f9951e786f386bbee7febe6fbf61d646a/evidence/spec-17/classification-progress/responses.json)。旧版前端刷新后首次查询直接收到 422 时，只读取失败原因，丢失已就绪期次和两期来源。[页面回归](../tests/change/changePageErrors.test.mjs)先复现了前期显示“暂无明确进度”，修复后核对原请求号、两期来源、公开原因、面积卡及重试按钮。

使用后端 `0d42c14f` 的隔离验收入口、一次性 PostgreSQL/PostGIS、真实 Chrome 登录和 GPU 推理 Worker。用两期真实影像和 DeepLabV3+（Xception）1.0.0 先完成前期分类，再从地物分类对比页面发起两个相同输入的请求。

- 两个请求共享结果。前期均为 REUSED，后期分别为 CREATED、WAITING。
- 仅将隔离 Worker 的推理时限设为 1 秒，使后期实际超时。原页面刷新后首次 GET 沿用原请求号，返回 422，未重复提交。矩阵区保留前期复用和就绪状态，后期标明本次新建、分类超时及公开原因。前期面积卡显示“本期分类结果已就绪。”，后期显示“推理容器超过运行时限”。加载遮罩退出，两张卡的重新查询按钮均禁用，任务可重试。
- 恢复 3600 秒时限后点击“重试任务”，原任务的重试接口以新请求号返回 202。前期复用，后期依次进入排队、准备资源和实际推理。页面随后显示计算矩阵、生成文件和完成。与同一组输入的原成功任务对照，分类栅格、矩阵、面积统计及最终文件等 31 项均一致。
- 重试成功后通过接口重放两份原始 POST，均返回 202 和 FAILED，前期仍为 SUCCEEDED，后期仍为 TIMEOUT，保留各自的 CREATED 和 WAITING，未生成额外作业。旧字段缺失和 202 重放的前端展示由组件测试覆盖。
- 首次自动检查在遮罩淡出时过早读取了可见状态。改为等待遮罩退出后复测通过。验收入口的 `stop` 和 `check` 已确认隔离资源清理完成。

`npm.cmd run test:change-session` 通过 70 项。`npm.cmd run check` 通过 432 项，0 失败、0 跳过，含上述专项。类型检查、Oxlint、ESLint 和生产构建通过，Vite 仍提示部分分块超过 500 kB。

## #49 交付前的验收记录

下文记录当时使用后端 `6d16de76` 的验收范围与限制。

### 自动检查

在 Windows 前端仓库根目录使用 Node.js 24.13.1 和 npm 11.16.0。

```powershell
npm.cmd test -- tests/change/changePageErrors.test.mjs tests/change/changeSession.test.mjs tests/change/changeResultVisualization.test.mjs
npm.cmd run type-check
npm.cmd run lint
npm.cmd run check
```

第一次统一检查发现[可视化测试](../tests/change/changeResultVisualization.test.mjs)的 Vite 加载清单缺少新组件。修正后该文件 16 项通过，三文件专项 83 项通过，首版 `bce5521` 统一检查 426 项通过。审查后补测了同一请求收到不完整响应时保留来源、重试使用新编号后清除来源的行为。修复提交 `c549bd8` 的三文件专项 84 项全部通过，类型检查、Oxlint 和 ESLint 通过。

最终 `npm.cmd run check` 退出码为 0。427 项测试全部通过，0 失败、0 取消、0 跳过，测试用时约 281 秒。Vue 和 TypeScript 类型检查、Oxlint、ESLint 和生产构建通过。Vite 提示部分压缩后的分块超过 500 kB。检查前后对比了本次改动文件的哈希，文件内容一致。

| 专项 | 验证内容 |
| --- | --- |
| [分类对比页面](../tests/change/changePageErrors.test.mjs) | 运行真实页面、会话和矩阵面板，替换网络及步骤条等界面依赖。验证旧响应、各期独立进度、矩阵计算、生成文件、终态、失败详情和刷新恢复。 |
| [会话](../tests/change/changeSession.test.mjs) | 检查提交超时后只查询一次、正常轮询退避、暂停恢复、请求身份、重试与迟到响应。 |

### 真实前后端联调

2026-12-18 用 Playwright 驱动 Chrome 159.0.8154.59 打开 Vite 生产构建，通过登录表单进入地物分类对比。后端使用 `scripts/model_worker_acceptance.py` 启动一次性 PostgreSQL/PostGIS 和 FastAPI，登记 #77 合成影像。通过隔离 API 上传已有的 `success-v1.zip`，用 `python -m model_worker` 验证版本可用，用 `python -m inference_worker` 逐个处理队列。两种 Worker 均使用隔离环境文件、受控运行配置和 `--once`。样例适配器实际执行 GPU 计算，验证范围限于任务链路。未使用业务库或业务影像，未模拟 API。

- 选取两幅未识别影像，在另一个标签页交换前后期再次提交。两个分析请求共享两个分类作业。第一次 Worker 返回 `processed: false`，查隔离库确认两项仍在排队。随后分别处理两个作业，页面显示完成和矩阵。再次提交生成新请求编号，无需重新运行推理即可得到结果。
- 运行中刷新，页面按原请求编号查询，没有再次 POST。将浏览器切换到离线，第一次查询失败后又重试 3 次，随后暂停。恢复联网并刷新，等待 3.2 秒，自动 GET 数为 0。点击「继续查询」后用原编号恢复，两个标签页最终均正常显示矩阵。
- 换一幅新影像，只补算后一期。使用 1 秒推理时限触发 HTTP 422，页面标出变化后和公开原因「推理容器超过运行时限」。第一次联调发现上方已就绪的前期面积卡也显示失败。点击「重试任务」向原任务的 `/retry` 端点提交新请求编号，恢复正常运行时限后得到完整矩阵。
- 修复后按照上面的 HTTP 422 超时响应做页面回归。真实页面复测时，可用显存低于受控配置要求的 2048 MiB。为单独验证前后期的失败反馈，给本次隔离推理 Worker 指定只包含另一个模型环境的临时配置，触发真实的 HTTP 422。后期显示「分类失败」和「模型运行环境未获部署批准」，前期在矩阵和面积卡均保持就绪。两张卡的加载遮罩都已退出，无效的「重新查询」按钮已禁用。点击「重试任务」后以新编号收到 HTTP 202。受显存限制，本次重试只验证至受理和恢复查询。前一次超时重试已验证至矩阵完成。

在最终提交 `c549bd8` 的生产构建中复测了以上运行环境不匹配、重试受理和双复用场景。双复用时收到 POST 202 和 GET 200，前后两期均显示就绪，页面呈现完整矩阵。

两个 Worker 运行 `--recover-only` 后，验收脚本通过 `stop` 正常退出。`check` 确认隔离数据库、临时资产、凭据、容器和工作目录已清理，前后端两个端口均已释放。

### 接口证据与交付边界

以下是实测响应中影响展示的部分。两期状态顺序为变化前、变化后。

| 请求及 HTTP 状态 | 总体阶段 | 实际返回 |
| --- | --- | --- |
| POST `/api/change-results` 202 | PREPARING | PENDING、PENDING |
| GET `/api/change-results/{request_id}` 202 | ENSURING_BEFORE | PROCESSING、PENDING。后期作业已先完成时仍观察到此组合 |
| GET 202 或在途任务再次提交 POST 202 | ENSURING_AFTER | SUCCEEDED、PROCESSING。已就绪的一期附带 `result_id` 和 `identity_sha256` |
| GET 422 | FAILED | `data.periods.after` 仅有 `status` 与 `reason`，`data.retryable` 为 true |
| POST `/api/change-results/{request_id}/retry` 202 | PREPARING | SUCCEEDED、PENDING |
| GET 200 | SUCCEEDED | 两期均为 SUCCEEDED，并返回矩阵 |

真实轮询未单独捕获矩阵计算和文件生成两个短暂阶段，已用组件测试覆盖。

初次验收时，[前端进度类型](../src/types/change/classification.ts) 中的 `source`、`execution_stage`、`task_status` 和 `failure.message` 尚待后端确认。#49 交付的字段与枚举和前端一致。`RUNNING` 本身只说明作业运行中。刷新时重新查询原请求，页面不持久化来源。
