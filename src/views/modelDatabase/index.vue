<script setup lang="ts">
import {
  Search,
  UploadFilled,
} from '@element-plus/icons-vue'
import {
  deleteModel,
  getModelList,
  updateModel,
  uploadModel as uploadModelApi,
} from '@/api/model'
import { ElMessage, ElMessageBox } from 'element-plus'
import type {
  FormInstance,
  FormItemRule,
  FormRules,
  TableColumnCtx,
  UploadFile,
  UploadRawFile,
  UploadUserFile,
} from 'element-plus'
import { onMounted, ref, watch } from 'vue'
import type { ModelRecord } from '@/types/model'

interface ModelForm {
  model_name: string
  model_type: string
  framework: string
  weight: string
  model_file: string
  description: string
}

interface EditModelForm {
  id: number | null
  model_name: string
  model_type: string
  framework: string
  description: string | null
  current_weight: string
  current_model_file: string
}

defineOptions({
  name: 'ModelDatabasePage'
})

const searchQuery = ref('')
const uploadDialogFormVisible = ref(false)
const formLabelWidth = '120px'
const modelFormRef = ref<FormInstance>()
const weightFileList = ref<UploadUserFile[]>([])
const modelFileList = ref<UploadUserFile[]>([])
const isUploading = ref(false)
const isLoading = ref(false)
const tableData = ref<ModelRecord[]>([])
const total = ref(0)
const editDialogVisible = ref(false)
const isEditing = ref(false)
const editFormRef = ref<FormInstance>()
const editWeightFileList = ref<UploadUserFile[]>([])
const editModelFileList = ref<UploadUserFile[]>([])
const editForm = ref<EditModelForm>({
  id: null,
  model_name: '',
  model_type: '',
  framework: '',
  description: '',
  current_weight: '',
  current_model_file: '',
})

const modelTypeMap: Record<string, string> = {
  semantic_segmentation: '地物识别',
  change_detection: '变化检测',
  target_extraction: '目标提取',
}

function formatModelType(row: ModelRecord) {
  return modelTypeMap[row.model_type] ?? row.model_type
}

async function fetchModels() {
  isLoading.value = true
  try {
    const res = await getModelList({
      page: pageForm.value.page,
      pageSize: pageForm.value.pageSize,
      keyword: searchQuery.value.trim(),
    })
    if (res.data.code === 200) {
      tableData.value = res.data.data.items
      total.value = res.data.data.total
    }
  } catch {
    ElMessage.error('获取模型列表失败')
  } finally {
    isLoading.value = false
  }
}

let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(searchQuery, () => {
  if (searchTimer) clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    pageForm.value.page = 1
    fetchModels()
  }, 400)
})

onMounted(fetchModels)

const modelTypeOptions = [
  { label: '地物识别', value: 'semantic_segmentation' },
  { label: '变化检测', value: 'change_detection' },
  { label: '目标提取', value: 'target_extraction' },
]
const frameworkOptions = [
  'PyTorch',
  'TensorFlow',
  'PaddlePaddle',
  'ONNX',
]
const modelForm = ref<ModelForm>({
  model_name: '',
  model_type: '',
  framework: '',
  weight: '',
  model_file: '',
  description: '',
})
const validateWeightFile: NonNullable<FormItemRule['validator']> = (_rule, _value, callback) => {
  if (!weightFileList.value.length) {
    callback(new Error('请上传模型权重'))
    return
  }

  callback()
}

const validateModelFile: NonNullable<FormItemRule['validator']> = (_rule, _value, callback) => {
  if (!modelFileList.value.length) {
    callback(new Error('请上传模型文件'))
    return
  }

  callback()
}

const modelFormRules: FormRules<ModelForm> = {
  model_name: [
    { required: true, message: '请输入模型名称', trigger: 'blur' },
    { min: 2, max: 40, message: '模型名称长度为 2 到 40 个字符', trigger: 'blur' },
  ],
  model_type: [
    { required: true, message: '请选择模型类型', trigger: 'change' }
  ],
  framework: [
    { required: true, message: '请选择模型框架', trigger: 'change' }
  ],
  weight: [
    { validator: validateWeightFile, trigger: 'change' }
  ],
  model_file: [
    { validator: validateModelFile, trigger: 'change' }
  ],
  description: [
    { required: true, message: '请输入模型描述', trigger: 'blur' },
    { min: 5, max: 200, message: '模型描述长度为 5 到 200 个字符', trigger: 'blur' },
  ]
}
const editFormRules: FormRules<EditModelForm> = {
  model_name: modelFormRules.model_name,
  model_type: modelFormRules.model_type,
  framework: modelFormRules.framework,
  description: [
    { max: 200, message: '模型描述不超过 200 个字符', trigger: 'blur' },
  ],
}
const pageForm = ref({
  page: 1,
  pageSize: 10
})

function changePage(page: number) {
  pageForm.value.page = page
  fetchModels()
}
function filterHandler(value: string, row: ModelRecord, column: TableColumnCtx<ModelRecord>) {
  const property = column.property as keyof ModelRecord
  return row[property] === value
}
function beforeUploadWeight(rawFile: UploadRawFile) {
  const isValid = /\.(pth|pt|h5|onnx|pdparams)$/i.test(rawFile.name)
  if (!isValid) {
    ElMessage.warning('模型权重仅支持 .pth、.pt、.h5、.onnx、.pdparams 文件')
    return false
  }

  modelForm.value.weight = rawFile.name
  return false
}

function beforeUploadModelFile(rawFile: UploadRawFile) {
  const isValid = /\.(py|zip)$/i.test(rawFile.name)
  if (!isValid) {
    ElMessage.warning('模型文件仅支持 .py 或 .zip 文件')
    return false
  }

  modelForm.value.model_file = rawFile.name
  return false
}

function handleWeightRemove() {
  modelForm.value.weight = ''
  modelFormRef.value?.validateField('weight')
}

function handleModelFileRemove() {
  modelForm.value.model_file = ''
  modelFormRef.value?.validateField('model_file')
}

function handleWeightChange(file: UploadFile) {
  modelForm.value.weight = file.name
  modelFormRef.value?.validateField('weight')
}

function handleModelFileChange(file: UploadFile) {
  modelForm.value.model_file = file.name
  modelFormRef.value?.validateField('model_file')
}

function handleUploadExceed() {
  ElMessage.warning('每项仅允许上传 1 个文件')
}

async function handleUploadSubmit(formEl?: FormInstance) {
  if (!formEl || isUploading.value) return

  const valid = await formEl.validate().catch(() => false)
  if (!valid) return

  const formData = new FormData()
  formData.append('model_name', modelForm.value.model_name)
  formData.append('model_type', modelForm.value.model_type)
  formData.append('framework', modelForm.value.framework)
  formData.append('description', modelForm.value.description)
  formData.append('weight', weightFileList.value[0].raw!)
  formData.append('model_file', modelFileList.value[0].raw!)

  isUploading.value = true
  try {
    const res = await uploadModelApi(formData)
    if (res.data.code === 200) {
      ElMessage.success('上传成功')
      closeDialog(modelFormRef.value)
      fetchModels()
    }
  } finally {
    isUploading.value = false
  }
}
function closeDialog(formEl?: FormInstance) {
  if (!formEl) return
  formEl.resetFields()
  weightFileList.value = []
  modelFileList.value = []
  uploadDialogFormVisible.value = false
}

function handleEdit(row: ModelRecord) {
  Object.assign(editForm.value, {
    id: row.id,
    model_name: row.model_name,
    model_type: row.model_type,
    framework: row.framework,
    description: row.description,
    current_weight: row.weight,
    current_model_file: row.model_file,
  })
  editWeightFileList.value = []
  editModelFileList.value = []
  editDialogVisible.value = true
}

function closeEditDialog(formEl?: FormInstance) {
  formEl?.resetFields()
  editWeightFileList.value = []
  editModelFileList.value = []
  editDialogVisible.value = false
}

async function handleEditSubmit(formEl?: FormInstance) {
  if (!formEl || isEditing.value) return

  const valid = await formEl.validate().catch(() => false)
  if (!valid) return

  const formData = new FormData()
  formData.append('model_name', editForm.value.model_name)
  formData.append('model_type', editForm.value.model_type)
  formData.append('framework', editForm.value.framework)
  formData.append('description', editForm.value.description ?? '')
  if (editWeightFileList.value.length) {
    formData.append('weight', editWeightFileList.value[0].raw!)
  }
  if (editModelFileList.value.length) {
    formData.append('model_file', editModelFileList.value[0].raw!)
  }

  isEditing.value = true
  try {
    const res = await updateModel(editForm.value.id!, formData)
    if (res.data.code === 200) {
      ElMessage.success('更新成功')
      closeEditDialog(editFormRef.value)
      fetchModels()
    } else {
      ElMessage.error(res.data.message || '更新失败')
    }
  } catch {
    ElMessage.error('更新失败')
  } finally {
    isEditing.value = false
  }
}

async function handleDelete(row: ModelRecord) {
  try {
    await ElMessageBox.confirm(`确认删除模型「${row.model_name}」？`, '提示', {
      type: 'warning',
    })
    const res = await deleteModel(row.id)
    if (res.data.code === 200) {
      ElMessage.success('删除成功')
      fetchModels()
    } else {
      ElMessage.error(res.data.message || '删除失败')
    }
  } catch {
    // 用户点取消，不处理
  }
}
</script>

<template>
  <div class="model-database-page">
    <el-card
      class="toolbar-card"
      shadow="never"
    >
      <div class="toolbar-row">
        <el-input
          v-model="searchQuery"
          class="search-input"
          :prefix-icon="Search"
          placeholder="搜索模型名称"
          clearable
        />
        <div class="toolbar-actions">
          <el-button
            type="primary"
            :icon="UploadFilled"
            @click="uploadDialogFormVisible = true"
          >
            上传模型
          </el-button>
        </div>
      </div>
    </el-card>

    <el-card
      shadow="never"
      class="table-card"
    >
      <template #header>
        <div class="table-header">
          <span class="table-title">模型储存仓库</span>
          <el-tag type="info">
            共 {{ total }} 条数据
          </el-tag>
        </div>
      </template>
      <el-table
        :data="tableData"
        :loading="isLoading"
        class="asset-table"
        table-layout="fixed"
        style="width: 100%"
      >
        <el-table-column
          prop="model_name"
          label="模型名称"
          align="center"
        />
        <el-table-column
          prop="model_type"
          label="模型类型"
          align="center"
          :formatter="formatModelType"
          :filters="[
            { text: '地物识别', value: 'semantic_segmentation' },
            { text: '变化检测', value: 'change_detection' },
          ]"
          :filter-method="filterHandler"
        />
        <el-table-column
          prop="framework"
          label="模型框架"
          align="center"
        />
        <el-table-column
          prop="weight"
          label="模型权重"
          align="center"
        />
        <el-table-column
          prop="model_file"
          label="模型文件"
          align="center"
        />
        <el-table-column
          prop="description"
          label="模型描述"
          align="center"
          min-width="180"
          show-overflow-tooltip
        />
        <el-table-column
          label="操作"
          align="center"
        >
          <template #default="scope">
            <el-button
              size="small"
              @click="handleEdit(scope.row)"
            >
              编辑
            </el-button>
            <el-button
              size="small"
              type="danger"
              @click="handleDelete(scope.row)"
            >
              删除
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <div class="pagination-wrap">
        <el-pagination
          background
          layout="prev, pager, next"
          :current-page="pageForm.page"
          :page-size="pageForm.pageSize"
          :total="total"
          @current-change="changePage"
        />
      </div>
    </el-card>
    <el-dialog
      v-model="uploadDialogFormVisible"
      title="上传模型"
      width="500"
    >
      <el-form
        ref="modelFormRef"
        :model="modelForm"
        :rules="modelFormRules"
        class="model-form"
      >
        <el-form-item
          label="模型名称"
          :label-width="formLabelWidth"
          prop="model_name"
        >
          <el-input
            v-model="modelForm.model_name"
            placeholder="请输入模型名称"
            autocomplete="off"
          />
        </el-form-item>
        <el-form-item
          label="模型类型"
          :label-width="formLabelWidth"
          prop="model_type"
        >
          <el-select
            v-model="modelForm.model_type"
            placeholder="请选择模型类型"
          >
            <el-option
              v-for="item in modelTypeOptions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          label="模型框架"
          :label-width="formLabelWidth"
          prop="framework"
        >
          <el-select
            v-model="modelForm.framework"
            placeholder="请选择模型框架"
          >
            <el-option
              v-for="item in frameworkOptions"
              :key="item"
              :label="item"
              :value="item"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          label="模型权重"
          :label-width="formLabelWidth"
          prop="weight"
        >
          <el-upload
            v-model:file-list="weightFileList"
            class="upload-demo"
            action="#"
            :auto-upload="false"
            :limit="1"
            accept=".pth,.pt,.h5,.onnx,.pdparams"
            :before-upload="beforeUploadWeight"
            :on-change="handleWeightChange"
            :on-remove="handleWeightRemove"
            :on-exceed="handleUploadExceed"
          >
            <el-button type="primary">
              上传权重文件
            </el-button>
          </el-upload>
        </el-form-item>
        <el-form-item
          label="模型文件"
          :label-width="formLabelWidth"
          prop="model_file"
        >
          <el-upload
            v-model:file-list="modelFileList"
            class="upload-demo"
            action="#"
            :auto-upload="false"
            :limit="1"
            accept=".py,.zip"
            :before-upload="beforeUploadModelFile"
            :on-change="handleModelFileChange"
            :on-remove="handleModelFileRemove"
            :on-exceed="handleUploadExceed"
          >
            <el-button type="primary">
              上传模型文件
            </el-button>
          </el-upload>
        </el-form-item>
        <el-form-item
          label="模型描述"
          :label-width="formLabelWidth"
          prop="description"
        >
          <el-input
            v-model="modelForm.description"
            type="textarea"
            :rows="3"
            placeholder="请输入模型描述"
          />
        </el-form-item>
      </el-form>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="closeDialog(modelFormRef)">
            取消
          </el-button>
          <el-button
            type="primary"
            :loading="isUploading"
            :disabled="isUploading"
            @click="handleUploadSubmit(modelFormRef)"
          >
            确认
          </el-button>
        </div>
      </template>
    </el-dialog>
    <el-dialog
      v-model="editDialogVisible"
      title="编辑模型"
      width="500"
    >
      <el-form
        ref="editFormRef"
        :model="editForm"
        :rules="editFormRules"
        class="model-form"
      >
        <el-form-item
          label="模型名称"
          :label-width="formLabelWidth"
          prop="model_name"
        >
          <el-input
            v-model="editForm.model_name"
            placeholder="请输入模型名称"
            autocomplete="off"
          />
        </el-form-item>
        <el-form-item
          label="模型类型"
          :label-width="formLabelWidth"
          prop="model_type"
        >
          <el-select
            v-model="editForm.model_type"
            placeholder="请选择模型类型"
          >
            <el-option
              v-for="item in modelTypeOptions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          label="模型框架"
          :label-width="formLabelWidth"
          prop="framework"
        >
          <el-select
            v-model="editForm.framework"
            placeholder="请选择模型框架"
          >
            <el-option
              v-for="item in frameworkOptions"
              :key="item"
              :label="item"
              :value="item"
            />
          </el-select>
        </el-form-item>
        <el-form-item
          label="模型描述"
          :label-width="formLabelWidth"
          prop="description"
        >
          <el-input
            v-model="editForm.description"
            type="textarea"
            :rows="3"
            placeholder="请输入模型描述"
          />
        </el-form-item>
        <el-form-item
          label="模型权重"
          :label-width="formLabelWidth"
        >
          <div class="current-file">
            当前文件：{{ editForm.current_weight }}
          </div>
          <el-upload
            v-model:file-list="editWeightFileList"
            class="upload-demo"
            action="#"
            :auto-upload="false"
            :limit="1"
            accept=".pth,.pt,.h5,.onnx,.pdparams"
            :on-exceed="handleUploadExceed"
          >
            <el-button type="primary">
              替换权重文件
            </el-button>
          </el-upload>
        </el-form-item>
        <el-form-item
          label="模型文件"
          :label-width="formLabelWidth"
        >
          <div class="current-file">
            当前文件：{{ editForm.current_model_file }}
          </div>
          <el-upload
            v-model:file-list="editModelFileList"
            class="upload-demo"
            action="#"
            :auto-upload="false"
            :limit="1"
            accept=".py,.zip"
            :on-exceed="handleUploadExceed"
          >
            <el-button type="primary">
              替换模型文件
            </el-button>
          </el-upload>
        </el-form-item>
      </el-form>
      <template #footer>
        <div class="dialog-footer">
          <el-button @click="closeEditDialog(editFormRef)">
            取消
          </el-button>
          <el-button
            type="primary"
            :loading="isEditing"
            :disabled="isEditing"
            @click="handleEditSubmit(editFormRef)"
          >
            确认
          </el-button>
        </div>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.model-database-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.toolbar-card,
.table-card {
  border-radius: 10px;
}

.toolbar-row {
  display: flex;
  gap: 12px;
  align-items: center;
}

.search-input {
  max-width: 520px;
}

.toolbar-actions {
  margin-left: auto;
}

.table-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.table-title {
  font-size: 22px;
  color: #1f2f46;
  font-weight: 700;
}

.table-header :deep(.el-tag) {
  font-size: 15px;
  line-height: 1;
  padding: 10px 14px;
  border-radius: 8px;
}

.table-header :deep(.el-tag__content) {
  font-size: 15px;
  line-height: 1;
}

.pagination-wrap {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  margin-top: 14px;
}

.model-form :deep(.el-select) {
  width: 100%;
}

.current-file {
  font-size: 12px;
  color: #909399;
  margin-bottom: 6px;
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
</style>
