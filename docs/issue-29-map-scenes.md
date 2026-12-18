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

## 浏览器复核（模拟接口）

使用 Playwright 打开本机 Vite 验收页，加载真实 Vue 组件、Pinia、OpenLayers 和 Axios 请求层。在 HTTP 边界提供模拟响应，在浏览器保存文件前记录下载动作。未连接业务后端，也未实际写入下载文件。

- 在两处变化检测界面查看转移 PNG、图例和前后期识别图，分别下载 PNG、GeoTIFF、图例和 ZIP。当前结果的转移文件及 ZIP 使用 `/change-results/{request_id}`，历史结果使用 `/change-results/history/{result_id}`。前后期识别图按对应的识别结果 ID 读取，两处变化地图的操作互不覆盖。
- 对当前变化、变化历史、识别历史和影像预览逐一进行首次定位、拖动缩放、卸载后重开同一内容和打开新地区的内容。重开时中心和缩放与移动后的实测值一致，新内容自动定位。预览延迟收到影像后仍保留已保存的视角，复位回到全图。
- 保持影像 ID 不变，将预览范围从东经 120°–121° 换为东经 100°–102°，预览按新范围定位。
- 对地物识别和影像比对左、右两图分别缩放。关闭比对同步后验证独立保存，重新挂载时逐一核对中心和缩放。
- 直接切换账号后触发旧地图的缩放，七个场景均无旧视角。
