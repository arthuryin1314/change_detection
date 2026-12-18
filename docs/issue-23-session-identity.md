# #23 会话与身份一致性

`users` Store 管理会话建立、资料读取与写入以及会话清除。Layout 和管理员守卫共用当前会话的资料请求。旧持久化记录中的身份与手机号验证状态由资料接口补齐。

## F10 地图视图接口

- `mapView.resetViews()` 清空七项内存视图，并更新 `viewVersion`。`users` 在退出、当前会话失效及实际换账号时调用。
- 地图组件在创建时取得当前 `viewVersion`，保存时传给 `saveView(scene, view, expectedVersion)`。退出或换号前创建的组件即使迟到保存也无法写入新账号的视图。
- F10 后续接入 `change` 和 `changeHistory` 页面时，沿用上述接口，并复用 [T04-05 跨账号集成用例](../tests/auth/sessionMap.test.mjs)。该用例对七个视图键执行写入、退出、登录、迟到保存及新账号写入。两个新增场景的实际页面操作随 F10 接入后复验。

## 专项证据

| 验收项 | 测试与观察 |
| --- | --- |
| T04-01 | [登录表单](../tests/auth/login.test.mjs) 提交后进入找回密码，分别在导航完成前后返回旧响应，Token、资料和跳转均未被旧响应改变。真实表单规则接受含 `!` 和首尾空格的旧密码，请求体原样保留。 |
| T04-02、BR03、BR06 | [用户管理与 Layout](../tests/user/userManagement.test.mjs) 并发读取共享一次请求，普通与管理员的页面及权限一致。直达管理页、刷新身份升级、已打开管理页换号、旧会话的管理权限响应迟到均有覆盖。 |
| T04-03、BR10 | [资料表单](../tests/user/accountProfile.test.mjs) 覆盖旧会话补全、手机号换绑和改名失效。管理页等待资料期间的新保存同时决定展示与权限，旧资料回包无法覆盖。 |
| T04-04 | [资料表单](../tests/user/accountProfile.test.mjs)、[会话失效](../tests/auth/authExpiry.test.mjs)、[匿名找回](../tests/auth/passwordRecovery.test.mjs) 和 [跨账号请求](../tests/auth/sessionMap.test.mjs) 覆盖当前及旧会话的 401、迟到改密、退出、注销回包以及切换会话后确认旧操作。 |
| T04-05 | [跨账号地图与请求](../tests/auth/sessionMap.test.mjs) 覆盖七个视图键清空、旧地图保存和旧请求失效。[变化页](../tests/change/changePageErrors.test.mjs) 与 [变化任务](../tests/change/changeSession.test.mjs) 覆盖旧页面查询失效与按用户恢复未完成任务。 |

专项使用真实 Vue 表单组件、校验规则、路由与 Store，网络响应在 Axios 适配器处控制顺序。未连接真实后端或图层服务。

用 Vite preview 与无头 Chrome 执行了五组实测，在 Playwright 网络边界模拟 API。浏览器在找回密码模块加载完成前后均能丢弃迟到的登录响应，并原样提交含 `!+&%#?` 的密码。普通用户与管理员在并发资料请求和刷新降权后均取得正确权限。当前 401 会清除会话，A 退出再登录 B 后，A 的旧影像查询 401 未影响 B 的令牌、影像或提示。注销取消未发送请求，409 只提示一次并保留会话，成功则返回登录页。五组均通过，页面异常为 0。
