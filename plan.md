# plan.md

## 功能概述

将模型数据库页面"上传模型"对话框的"确认"按钮接入后端 `POST /api/models/upload` 接口。通过 `multipart/form-data` 提交表单字段与两个文件，上传成功后显示成功提示并关闭对话框；上传失败由 `request.js` 统一弹出错误提示。表格数据暂保持本地静态数据不变，待后续补充 GET 接口后再做列表联动。

## 技术决策

- 直接传入 `FormData` 实例给已有的 `src/api/model.js` 中的 `uploadModel` 函数，axios 自动设置 `Content-Type: multipart/form-data`
- JWT token 已由 `request.js` 请求拦截器自动附加，无需额外处理
- 导入时重命名为 `uploadModelApi`，避免与组件内本地函数 `uploadModel` 命名冲突
- 新增 `isUploading` ref 控制按钮 loading 状态，防止重复提交

## 前置条件

- `src/api/model.js` 中 `uploadModel` 函数已存在，无需修改
- `src/utils/request.js` 已配置 Bearer token 拦截器，baseURL 为 `/api`，失败时自动弹出错误提示
- 后端接口：`POST /api/models/upload`，需登录态（token）

---

## Steps

### Step 1：接入上传接口（已完成）

**目标**：修改 `src/views/modelDatabase/index.vue`，让"确认"按钮真正调用后端接口，上传成功后关闭对话框并提示成功。

**修改文件**：
- `src/views/modelDatabase/index.vue`（修改）

**具体操作**：

1. 在 `<script setup>` 顶部新增导入：
   ```js
   import { uploadModel as uploadModelApi } from '@/api/model'
   ```

2. 新增上传中状态：
   ```js
   const isUploading = ref(false)
   ```

3. 将原 `async function uploadModel(formEl)` 重命名为 `handleUploadSubmit(formEl)`，内容改写为：
   - 表单校验通过后，构建 `FormData`，依次 append：
     - `model_name`、`model_type`、`framework`、`description`（文本字段）
     - `weight`（`weightFileList.value[0].raw`，File 对象）
     - `model_file`（`modelFileList.value[0].raw`，File 对象）
   - 设置 `isUploading.value = true`
   - `try/finally` 包裹 `await uploadModelApi(formData)`
   - 成功（`res.data.code === 200`）：`ElMessage.success('上传成功')`，调用 `closeDialog(modelFormRef.value)`
   - `finally` 块：`isUploading.value = false`
   - 错误由 `request.js` 响应拦截器统一处理，不需要额外 catch

4. 在模板"确认"按钮上：
   - `@click` 改为 `handleUploadSubmit(modelFormRef)`
   - 添加 `:loading="isUploading"` 与 `:disabled="isUploading"`

**预期效果**：
- 点击"确认"触发表单校验，校验通过后按钮显示 loading
- Network 面板可见 `POST /api/models/upload`，Content-Type 为 `multipart/form-data`，请求头含 `Authorization: Bearer <token>`
- 接口返回 200 → 弹出"上传成功"，对话框关闭，表单重置
- 接口返回非 200 / 网络错误 → `request.js` 自动弹出错误提示，对话框保持打开

**验收标准**：
- [ ] Network 面板可见 multipart/form-data 请求，含两个文件字段
- [ ] 请求头包含 `Authorization: Bearer <token>`
- [ ] 上传成功后对话框关闭，表单字段清空，文件列表清空
- [ ] 上传中"确认"按钮为 loading 状态，不可重复点击
- [ ] 上传失败时对话框保持打开，错误提示正常弹出

**风险点**：
- ⚠️ `weightFileList.value[0].raw` 须为原始 `File` 对象；`el-upload` 设置 `:auto-upload="false"` 时 `.raw` 由 Element Plus 2.x 自动附加，可正常使用
- ⚠️ 若用户未选文件就提交，`weightFileList.value[0]` 为 `undefined`；已有表单校验（`validateWeightFile` / `validateModelFile`）会拦截，无需额外处理

---

## 整体风险清单

| 风险 | 影响 | 缓解方案 |
|---|---|---|
| 后端无列表接口 | 上传后表格不更新 | 已知，当前 scope 不处理，待后续补充 GET 接口 |
| token 过期 | 接口返回 401 | `request.js` 自动跳转登录页，已覆盖 |
| 重复点击提交 | 重复上传 | `isUploading` + `:disabled` 按钮 guard |

---

## 注意事项

- 只修改 `src/views/modelDatabase/index.vue` 一个文件，`src/api/model.js` 无需改动
- 不要改动 mock 的 `tableData`，保持原样
- 执行完 Step 1 后等待 Claude Code 审查，不要自行扩展功能
- 遇到 plan 未覆盖的情况，停下来报告，不要自行决策
