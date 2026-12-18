# #25 路由模块与自动菜单验收

[工单 #25](https://github.com/arthuryin1314/change_detection/issues/25) 对应 [Spec #17](https://github.com/arthuryin1314/change_detection/issues/17) 的 T03-12、T03-13 和 T04-11。前端基准为 `a60e8b9`。

| 验收项 | 自动化覆盖 |
| --- | --- |
| T03-12 路由兼容 | 分析容器从冷直达和其他业务页进入均打开原影像比对页。分类对比和二值变化检测保留各自地址和路由名。识别和变化历史直达保留分页、结果标识及变化模式。见[路由回归](../tests/history/historyRoutes.test.mjs)。 |
| T03-13 菜单和面包屑 | 仅在路由中声明 `meta.menu` 就可生成侧栏入口并按顺序放置，菜单名默认取页面标题。打开隐藏历史页时保留来源菜单选中项，面包屑显示历史页标题。见[侧栏回归](../tests/router/sidebar.test.mjs)。 |
| T04-11 管理员权限 | 新路由的 `meta.requiresAdmin` 同时控制侧栏和直达访问。原用户管理测试继续覆盖普通账号直达、服务端升级、资料与导航并发、迟到结果以及管理页切换到普通账号。见[侧栏回归](../tests/router/sidebar.test.mjs)和[用户管理回归](../tests/user/userManagement.test.mjs)。 |

分析容器原本使用相对跳转 `compare`。冷直达 `/changeDetection` 在基准上会进入未注册的 `/compare`，从分析页点击面包屑时则能打开影像比对。现在按路由名 `Compare` 跳转，两种入口统一到 `/changeDetection/compare`。

自动化使用内存路由与测试渲染器，用户资料请求由测试适配器提供。真实浏览器中的刷新、前进后退、菜单图标与分组、页面缓存和真实会话联调另行验收。

## 统一检查

在前端仓库执行 `npm run check`，退出码为 0。351 项测试全部通过，失败、取消、跳过和待办均为 0。Vue 与 TypeScript 类型检查、Oxlint、ESLint 及 Vite 生产构建均通过。Vite 提示部分压缩后的分块超过 500 kB。
