# #28 影像变更通知验收

[工单 #28](https://github.com/arthuryin1314/change_detection/issues/28) 对应 [Spec #17 V1.1](https://github.com/arthuryin1314/change_detection/issues/17) 的 T03-09、T04-09 和 T04-10。前端基准为 `1bb0e95`。

## 验收范围

在同一浏览器标签页内，数据管理成功上传、编辑或删除影像后，正在使用的页面刷新自己的列表。缓存页面等到再次打开时再读取。各页的筛选、页码和选择保留在各自页面内。切换账号会清除旧会话的通知。

数据管理和历史详情共用 [影像预览弹窗](../src/components/image/ImagePreviewDialog.vue)。数据管理使用目录行，历史详情按影像 ID 和原始内容的 SHA256 读取来源影像。

## 专项用例

| 验收项 | 自动化验证 |
| --- | --- |
| T04-09 活跃和缓存页面 | [目录通知](../tests/image/imageCatalogNotifications.test.mjs)覆盖增删改、连续变更后重新激活、无变更时复用列表、数据管理保留关键词和页码。[影像比对](../tests/compare/compareMapReset.test.mjs)检查一侧改名、另一侧删除，以及交换左右图时复用已完成或在途的详情查询。 |
| T04-09 已选影像与任务 | [地物识别](../tests/identification/identificationPage.test.mjs)检查刷新时禁用旧选项和新提交，删除后仍可查看原结果。[识别会话](../tests/identification/identificationSession.test.mjs)检查替换源文件后旧结果不会叠在新底图上。[分类对比](../tests/change/changeSession.test.mjs)检查原任务仍可完成，并禁止用已删除的影像再次提交。 |
| T04-10 换号 | [目录通知](../tests/image/imageCatalogNotifications.test.mjs)延迟旧账号的查询和编辑响应，核对新账号表格内容和查询次数。[登录过期](../tests/auth/authExpiry.test.mjs)检查旧删除确认、迟到回包、登录过期提示和失败后重试。 |
| T03-09 预览 | [共用弹窗](../tests/image/imagePreviewDialog.test.mjs)检查加载下一来源时移除旧图层，旧定位回调失效。[历史预览](../tests/history/historyImagePreview.test.mjs)检查先发后到和关闭后返回的请求。 |

## 验证命令

在前端仓库根目录执行以下命令。

```powershell
node --import jiti/register --test --test-concurrency=1 tests/image/imageCatalogNotifications.test.mjs tests/image/imagePreviewDialog.test.mjs tests/history/historyImagePreview.test.mjs
npm.cmd run check
```

2026-12-18 在 Windows、Node.js 24.13.1、npm 11.16.0 上验证。第一条命令通过 14 项专项测试。首次统一检查发现 6 项登录过期相关测试未安装 Pinia，在测试挂载时补齐后，原断言全部通过。审查修复后重跑统一检查，393 项测试全部通过，0 失败、0 跳过，测试阶段耗时约 277 秒。Vue 和 TypeScript 类型检查、Oxlint、ESLint、Vite 生产构建均通过，统一命令退出码为 0。Vite 仍提示部分压缩分块超过 500 kB。

## 浏览器复核

使用本机无头 Chrome 打开 Vite 生产构建，在浏览器网络边界模拟账号、影像接口和分片上传响应。操作使用实际的 Vue 页面、路由、Pinia、Element Plus 表格和表单。未连接业务后端，未上传真实影像，也未验证 GeoServer 瓦片或模型推理。

1. 准备 9 条影像，在影像比对的左表翻到第 2 页，选中第 5 条，在右表第 1 页选中第 2 条。打开地物识别再回到影像比对，确认影像目录没有重复请求。
2. 到数据管理搜索第 5 条并改名，使其不再匹配搜索词。返回影像比对，检查左表和标题中的名称、右侧选择和两张表的当前页。
3. 回到数据管理，检查原搜索词仍在。搜索并删除右表选中的影像。返回比对页检查右侧选择已清空，左侧仍保留原选择。到地物识别检查下拉选项。
4. 在数据管理上传新影像。返回影像比对和地物识别，检查列表和下拉选项中能否直接看到新影像。

改动前的本机构建在第 2 步复现了问题。编辑成功后，返回比对页没有发出新的影像列表请求，表格和标题仍显示旧名称。

修复后以上四步通过。左右表格各按自己的页码重查一次，选中项改名后标题随之更新。删除右侧影像只清除右侧选择。地物识别在改名和删除期间保持缓存，返回时只查询一次。上传后返回两个页面均可看到新增影像。
