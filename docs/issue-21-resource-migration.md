# #21 前端资源归位验收

对照基准 `9005c7d90e12f4a8a4b33a945cbb49e2f8d78b8d`。以下路径均相对于前端仓库根目录。

## 源码与静态资源

| 原文件 | 迁移后 |
| --- | --- |
| `src/api/users.ts` | 拆为 `src/api/auth/authentication.ts` 和 `src/api/user/accounts.ts`，分别处理认证与短信、资料与用户管理 |
| `src/types/user.ts` | 拆为对应的 `src/types/auth/authentication.ts` 和 `src/types/user/accounts.ts`，共享短信凭据归入 `src/types/common.ts` |
| `src/api/images.ts`、`src/types/image.ts` | 分别归入 `src/api/image/catalog.ts`、`src/types/image/catalog.ts` |
| `src/api/identificationResults.ts`、`src/types/identificationResult.ts` | 分别归入 `src/api/identification/results.ts`、`src/types/identification/results.ts` |
| `src/api/segment.ts`、`src/types/segment.ts` | 分别归入 `src/api/identification/segment.ts`、`src/types/identification/segment.ts`，保留直接分割调用 |
| `src/api/changeResults.ts`、`src/types/changeResult.ts` | 分别归入 `src/api/change/classification.ts`、`src/types/change/classification.ts`，保留分类、历史、文件和报告接口 |
| `src/api/binaryChangeTasks.ts`、`src/types/binaryChange.ts` | 分别归入 `src/api/change/binary.ts`、`src/types/change/binary.ts`，任务 ID 校验移至 `src/utils/change/binaryTaskId.ts` |
| `src/api/model.ts`、`src/types/model.ts` | 分别归入 `src/api/model/catalog.ts`、`src/types/model/catalog.ts` |
| `src/api/productionModelCatalog.ts` | 归入 `src/api/model/productionCatalog.ts`，生产模型类型移至同名的 `src/types/model/productionCatalog.ts` |
| `src/api/vectorExport.ts` | 归入 `src/api/result/vectorExport.ts`，矢量格式类型移至同名的 `src/types/result/vectorExport.ts` |
| `src/api/vectorExportTimeout.ts` | 归入 `src/api/result/vectorExportTimeout.ts`，继续由客户端和 Vite 代理共用 |
| `src/types/historyDeletion.ts` | 归入 `src/types/result/historyDeletion.ts` |
| `src/utils/phoneRules.ts`、`src/utils/passwordRules.ts` | 归入 `src/utils/auth/` |
| `src/utils/request.ts`、`src/utils/apiError.ts` | 归入 `src/utils/http/` |
| `src/components/map/` 下的 `openlayers.ts`、`projections.ts`、`classificationRender.ts` | 归入 `src/utils/map/` |
| `src/views/change/components/changeResultVisualization.ts` | 归入 `src/utils/change/` |
| `src/utils/areaUnits.ts` 和 `src/api/changeResults.ts` 中的面积单位类型 | 换算工具归入 `src/utils/result/areaUnits.ts`，两个单位类型合为 `src/types/common.ts` 中的 `AreaUnit` |
| `src/icons/font_5131793_mjw25r2w47b/` 下的 CSS、JSON 和三种字体文件 | 整套归入 `src/assets/icons/` |
| `src/assets/地球图.jpeg` | 归入 `src/assets/images/` |

Git 识别出 33 个源文件或资源重命名。五个新增路径承接拆出的用户 API、用户类型、生产模型类型、矢量格式类型及二值任务 ID 校验。49 个 Vue 单文件组件仍位于原路径，函数体及组件模板与基准一致。`public/` 的固定路径以及页面内已有的下载实现继续沿用。

## 测试迁移

| 原文件（在 `tests/` 下） | 新目录（在 `tests/` 下） | 用例数 |
| --- | --- | ---: |
| `authExpiry.test.mjs` | `auth/` | 6 |
| `passwordRules.test.mjs` | `auth/` | 6 |
| `changeResultArtifacts.test.mjs` | `change/` | 3 |
| `viteProxy.test.mjs` | `config/` | 11 |
| `identificationResults.test.mjs` | `identification/` | 9 |
| `imageCatalog.test.mjs` | `image/` | 8 |
| `openlayers.test.mjs` | `map/` | 3 |
| `areaUnits.test.mjs` | `utils/` | 2 |

测试文件名和断言与基准一致。六个定向 npm 命令只更新文件路径，另两份仍可由 `node --test` 单独运行。`npm test` 保留递归收集、`jiti/register` 和串行参数。完整命令见 [README](../README.md)。

## 验证结果

| 验证 | 结果 |
| --- | --- |
| 基准 `npm test` | 28 个测试文件，314 项通过，0 失败、取消或跳过 |
| 迁移后 `npm run check` | 退出 `0`。28 个测试文件，314 项通过，0 失败、取消或跳过。逐项对照测试执行日志，用例名称与出现次数均和基准一致。类型检查、Oxlint、ESLint 和 Vite 生产构建均通过 |
| 定向红绿验证 | 地图、认证过期、密码规则、影像目录、面积换算、变化结果文件、识别结果测试均先因新模块路径缺失失败，迁移后通过 |
| Vite 代理定向验证 | 五个代理配置用例通过，包含直接分割和三种矢量导出的超时约定 |
| 测试替身路径追踪 | 8 个文件的 91 项通过，观察到的 17 个路径匹配与替身加载分支全部命中 |
| 源码对照 | 718 个函数体含回调一致。Vue 组件模板一致，页面样式只调整背景图路径 |
| 构建产物浏览器验收 | 本机 Vite preview 通过 Playwright 无头 Chrome 检查。登录与注册背景图均可解码为 2343 × 1424，卫星图标字体可加载，`/weixing.png` 内容一致。模拟用户资料、模型目录和剪贴板后，打包说明可展开，复制内容与界面的 413 个字符一致。实际点击下载的 LCD-Net 示例压缩包为 9,695,717 字节，与 `public/` 原包的 SHA256 一致 |

Vite 在 6.15 秒内完成生产构建，并提示一个压缩后的 JS 分块超过 500 kB。
