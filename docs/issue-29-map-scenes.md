# #29 七个地图场景与资源来源解耦验收

[工单 #29](https://github.com/arthuryin1314/change_detection/issues/29) 对应 [Spec #17](https://github.com/arthuryin1314/change_detection/issues/17) 的 T03、T04 和 T08。前端基准为 `0f57abe`。

## 专项用例

| 验收项 | 自动化验证 |
| --- | --- |
| 七个视角分别恢复 | [地图与会话](../tests/auth/sessionMap.test.mjs)通过真实底图组件发送移动结束事件，为七个场景写入不同的中心和缩放，重新挂载后逐一核对。未移动的初始地图不写入视角。 |
| 重开和切换 | [变化检测](../tests/change/changeResultVisualization.test.mjs)、[识别历史](../tests/identification/identificationHistoryRender.test.mjs)和[影像预览](../tests/image/imagePreviewDialog.test.mjs)覆盖重开同一内容恢复视角、切到新内容自动定位。影像预览还覆盖延迟加载、复位至全图、同一 ID 替换文件后按新的范围定位。 |
| 退出及换号 | [地图与会话](../tests/auth/sessionMap.test.mjs)使用退出入口和登录表单验证七个视角清空。另覆盖直接换账号时旧地图的移动及旧请求回包，确认无法恢复旧会话状态。 |
| 当前及历史资源 | [变化检测](../tests/change/changeResultVisualization.test.mjs)从当前及历史父组件验证转移图、图例、单文件和 ZIP 的来源及标识。单独调整地图场景时资源来源仍正确，历史缺少文件描述时不查当前结果。[接口路径](../tests/identification/identificationResults.test.mjs)核对两组 URL。 |

## 验证命令

在前端仓库根目录执行以下命令。

```powershell
node --import jiti/register --test --test-concurrency=1 tests/auth/sessionMap.test.mjs tests/change/changeResultVisualization.test.mjs tests/identification/identificationHistoryRender.test.mjs tests/identification/identificationResults.test.mjs tests/image/imagePreviewDialog.test.mjs tests/map/openlayers.test.mjs
npm.cmd run check
```

2026-12-18 在 Windows、Node.js 24.13.1、npm 11.16.0 上验证。第一条命令通过 46 项专项测试，0 失败、0 跳过。改动前的测试复现了历史转移图走当前接口、历史缺文件描述时向当前接口发出请求。定位相关失败用例复现了自动适配覆盖已保存的视角，以及同一 ID 的影像替换后无法定位到新范围。

统一检查退出码为 0。全量测试通过 401 项，0 失败、0 跳过，耗时约 267 秒。Vue 和 TypeScript 类型检查、Oxlint、ESLint、Vite 生产构建均通过。Vite 提示部分压缩分块超过 500 kB。最后补入的资源来源与地图场景交叉用例由随后运行的 46 项专项测试验证。

审查后，`dee8826` 加强了影像预览和识别历史的组件测试。预览通过底图的移动事件保存视角，再关闭并重开。识别历史在同一详情页切换记录，核对请求、图层范围和定位。这两个文件的 18 项测试及 Oxlint、ESLint 均通过。这次仅修改测试，未重跑全量检查。

## 浏览器复核（模拟接口）

使用 Playwright 打开本机 Vite 验收页，加载真实 Vue 组件、Pinia、OpenLayers 和 Axios 请求层。在 HTTP 边界提供模拟响应，在浏览器保存文件前记录下载动作。未连接业务后端，也未实际写入下载文件。

- 在两处变化检测界面查看转移 PNG、图例和前后期识别图，分别下载 PNG、GeoTIFF、图例和 ZIP。当前结果的转移文件及 ZIP 使用 `/change-results/{request_id}`，历史结果使用 `/change-results/history/{result_id}`。前后期识别图按对应的识别结果 ID 读取，两处变化地图的操作互不覆盖。
- 对当前变化、变化历史、识别历史和影像预览逐一进行首次定位、拖动缩放、卸载后重开同一内容和打开新地区的内容。重开时中心和缩放与移动后的实测值一致，新内容自动定位。预览延迟收到影像后仍保留已保存的视角，复位回到全图。
- 保持影像 ID 不变，将预览范围从东经 120°–121° 换为东经 100°–102°，预览按新范围定位。
- 对地物识别和影像比对左、右两图分别缩放。关闭比对同步后验证独立保存，重新挂载时逐一核对中心和缩放。
- 直接切换账号后触发旧地图的缩放，七个场景均无旧视角。

## 真实前后端联调（2026-12-18）

验收通过。Chrome 加载前端 `dee8826` 的生产构建，连接后端 `6d16de76`。使用后端 `scripts/model_worker_acceptance.py` 创建独立的 PostgreSQL 15.13 / PostGIS 3.5.2 测试库，并使用 GeoServer 2.28.2 临时工作区。业务接口、身份认证、地图瓦片和文件下载均使用真实服务。

两个账号通过分片上传接口共上传三张 256 × 192、EPSG:4326 的合成 RGB GeoTIFF 和配套边界。独立的 Docker 构建 Worker 验证了 EfficientViM 1.0.2。通过页面提交地物识别和分类对比，推理 Worker 完成两次推理。对调两期影像后得到第二组内容不同的变化结果，用于检查切换记录时是否取错文件。

| 验收项 | 实测结果 |
| --- | --- |
| 数据管理预览 | GeoServer 返回 PNG 瓦片。拖动缩放后关掉预览再重开，中心和缩放保持一致。重开时没有新增瓦片请求，画布上仍有影像像素。 |
| 影像比对左图、右图和地物识别 | 关闭同步后分别操作左右两图，再切到地物识别并缩放。往返两个页面，三个视图分别保留各自的中心和缩放。 |
| 识别历史 | 拖动缩放后返回列表，重开同一记录恢复原视角。返回地物识别页时，当前识别视图保持不变。 |
| 当前分类对比和变化历史 | 操作每张地图前后核对七个场景，只有目标场景改变。重开同一历史记录恢复视角。切换变化前、变化后、前后叠加和转移主图时视角保持不变。 |
| 资源来源 | 两组当前结果按 `request_id` 读取转移图、图例、单文件和 ZIP，历史按 `history/{result_id}` 读取，均返回 200。前后期分类图按各自识别结果 ID 渲染。交替打开两条历史记录下载 PNG，均与对应原件一致。 |
| 退出、换号及迟到保存 | 七个场景都有视角时从页面退出，七项全部清空。账号 B 登录后只看到自己的影像，预览定位到新地区。记录账号 A 的一次真实地图保存参数，在 B 登录后通过 Pinia 主动重放，七项仍为空。 |
| 账号隔离 | 账号 B 直接请求账号 A 的一组当前和历史资源，包括 PNG、GeoTIFF、图例和 ZIP，共 8 次，全部被拒绝。 |

重复提交相同的两期影像时，后端将临时记录标记为 `FAILED / MERGED`，错误码为 `CHANGE_RESULT_MERGED`。核对请求映射，两次请求均指向同一条成功结果，符合后端合并逻辑。

### 下载内容核验

两组结果分别从当前页和历史页保存 PNG、GeoTIFF、图例和 ZIP。12 份单文件与后端原件逐字节一致。4 个 ZIP 均通过 CRC 校验，每个压缩包仅含上述三个文件，解压内容与原件一致。两组转移栅格的尺寸均为 256 × 192，坐标系均为 EPSG:4326，像元值集合不同。下载完成后，后端没有残留临时 ZIP。

本轮同一组结果在两个入口下载的文件具有相同的 SHA256。下表记录本轮样例的校验值。

| 影像顺序 | ZIP SHA256 | transition.tif SHA256 |
| --- | --- | --- |
| 第一期 → 第二期 | `863648d7b286b512960d749ba0c7c534416a2d2bebecf546059d8de35bd03894` | `f76c9c64ee150e2a86bd13c4e8172807fb3a0e56704e79b68580f4ad870281b4` |
| 第二期 → 第一期 | `2a692c6d2705d15e0d63453284cdc4aa6cce0d092bca474f66a06d36bc27fe1b` | `a43cfd425b65779d6e3731c71303f0f5af74a1993625b8e275d4a8dd603bf662` |

### 验收范围与清理

本轮在同一浏览器会话中验证，未使用业务库或业务影像。已拦截外部天地图请求，未评估外部底图、大图性能、模型精度或其他浏览器。旧页面迟到保存的时序由测试控制。

临时 GeoServer 工作区删除后复查返回 404。服务仍占用一张测试影像，确认没有活动连接后执行一次 JVM 垃圾回收，文件已释放，服务未重启。项目隔离环境的 `check` 命令确认数据库、临时资产、Worker 凭据、容器和任务目录已清理。临时前后端端口均已释放。
