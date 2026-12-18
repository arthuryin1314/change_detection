# #22 页面、组件与组合函数归位验收

对照基准 `145f6c27989fa060a8ce769e5a72b4807094dcf0`。以下路径相对于前端仓库根目录。

## 页面归位

| 原目录（位于 `src/views/`） | 新目录（位于 `src/views/`） |
| --- | --- |
| `login/`、`signUp/`、`forgotPassword/` | `auth/login/`、`auth/signUp/`、`auth/forgotPassword/` |
| `layout/`、`compare/`、`userManagement/` | 原目录，换号弹窗放入 `layout/components/` |
| `database/` | `image/` |
| `identification/`、`identificationHistory/` | `identification/detection/`、`identification/history/` |
| `changeDetection/` | `change/`，继续承载分析子路由和页面缓存 |
| `change/`、`binaryChange/`、`changeHistory/` | `change/classification/`、`change/binary/`、`change/history/` |
| `modelDatabase/`、`statistic/` | `model/`、`statistics/` |

路由继续懒加载各页的 `index.vue`。页面专属组件放入该页的 `components/`，路由入口与该页专属 TypeScript 同级。原二值任务、模型目录与模型版本模块分别归为 `binaryChangeTask.ts`、`modelCatalog.ts`、`modelVersions.ts`。

## 公共代码

| 目录 | 内容 |
| --- | --- |
| `src/components/auth/` | `PasswordHint` |
| `src/components/image/` | `ImageSelectionTable`、`ImagePreviewDialog` |
| `src/components/map/` | `BaseOlMap`、`MapTools` |
| `src/components/change/` | `ChangeMatrixSummary`、`ChangeResultVisualization`、`BinaryChangeResultDetail`、`ChangeReportPreview` |
| `src/components/result/` | `ClassAreaSummary`、`ResultSourceSummary`、`ResultVectorExport` |
| `src/components/history/` | `ResultHistoryPage`、`HistoryListPanel`、`HistoryDeletionReasons` |
| `src/composables/auth/` | `usePhoneSms.ts` |
| `src/composables/history/` | `useResultHistoryPage.ts` 和它使用的 `resultHistorySession.ts`，以及两处历史详情共用的 `useHistoryImagePreview.ts` |
| `src/composables/report/` | `useChangeReport.ts` |

登录和找回密码共用 `src/utils/auth/phonePrefill.ts`，仍通过同一模块一次性移交手机号。公共文件无需引用页面私有文件或类型。

## 测试归位

| 原测试文件（位于 `tests/`） | 按职责拆分后（位于 `tests/`） | 用例数 |
| --- | --- | ---: |
| `accountRoles.test.mjs` | `auth/signUp.test.mjs`、`auth/login.test.mjs`、`auth/passwordRecovery.test.mjs` | 11、1、13 |
| `accountRoles.test.mjs` | `user/accountProfile.test.mjs`、`user/userManagement.test.mjs` | 14、7 |
| `modelCatalogPage.test.mjs` | `model/modelCatalogPage.test.mjs`、`model/modelUpload.test.mjs`、`model/modelVersions.test.mjs` | 11、11、7 |

其余 18 个文件从 `tests/` 顶层迁入业务目录。下表省略 `.test.mjs` 后缀。

| 目录（位于 `tests/`） | 迁入的测试 | 沿用原路径的测试 |
| --- | --- | --- |
| `auth/` | | `authExpiry`、`passwordRules` |
| `change/` | `binaryChangePage`、`changeHistoryModelAvailability`、`changePageErrors`、`changeReport`、`changeResultVisualization`、`changeSession` | `changeResultArtifacts` |
| `compare/` | `compareMapReset`、`compareSession` | |
| `config/` | `viteDependencies` | `viteProxy` |
| `history/` | `historyImagePreview`、`historyRoutes`、`resultHistorySession`、`useResultHistoryPage` | |
| `identification/` | `identificationHistoryRender`、`identificationPage`、`identificationSession` | `identificationResults` |
| `image/` | `imagePreviewDialog`、`imageWorkflow` | `imageCatalog` |
| `map/` | | `openlayers` |
| `utils/` | | `areaUnits` |

`tests/support/` 共用 Vite 加载、Vue 内存渲染器、路由和账号、模型数据样例。各场景继续使用原有的替身和特殊编译设置。`npm test` 仍串行执行发现的测试，地图专用 `jiti/register` 及各定向命令均保留。

## 验证

- 源码对照覆盖 115 份 Vue 和 TypeScript 文件，其中 55 份移动，333 处本地引用迁移前后的目标一致。业务代码只更改了导入及历史影像预览组合函数名称。跨页面私有引用为零，路由结构、地址、参数与 5 个缓存组件名称保持一致。
- 历史源影像预览在迁移前加载新入口时报模块不存在，迁移后同一测试的 3 项用例通过，覆盖正常打开与关闭、读取失败以及快速切换的过期响应。
- 对照测试注册与断言，269 处测试注册在归一化两处源码 URL 和预览函数名称后逐条相同，1,711 行断言的内容和出现次数一致。定向脚本引用的 15 个测试路径均存在。
- 测试文件由 28 个增至 34 个。基线 `npm test` 和迁移后 `npm run check` 均执行并通过 314 项。对照实际运行日志，用例名称和出现次数完全一致，无失败、取消或跳过。类型检查、Oxlint、ESLint 和生产构建均通过，Vite 提示有压缩后大于 500 kB 的分块。
- 使用 Vite preview 和 Playwright 的无头 Chrome 模拟 API、底图及 WMS，确认 13 个页面入口可渲染。检查了匿名和默认跳转、手机号一次性预填、普通用户和管理员的菜单及访问权限、面包屑、影像与模型筛选、影像比对卷帘和识别页面缓存。
- 浏览器访问了识别、分类和二值历史详情深链接，核对分页、模式和结果标识，以及返回列表、浏览器前进后退与刷新。识别历史和分类历史共打开、关闭 3 次源影像预览，请求的影像 ID 和 `expected_sha256` 均与详情匹配。浏览器没有页面异常和控制台错误。验证使用模拟数据，未连接真实后端或地图服务。
