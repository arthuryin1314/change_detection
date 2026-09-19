<script setup lang="ts">
import { ElMessage } from 'element-plus'
import type { UploadFile, UploadUserFile } from 'element-plus'
import { shallowRef, watch } from 'vue'
import { updateModel, uploadModel } from '@/api/model'
import type { ModelRecord } from '@/types/model'
import {
  createModelAssetEditor,
  FRAMEWORK_OPTIONS,
  MODEL_FILE_ACCEPT,
  MODEL_TYPE_OPTIONS,
  WEIGHT_FILE_ACCEPT,
  type AssetSlotName,
} from '../modelAssetEditor'

const visible = defineModel<boolean>({ required: true })

const props = defineProps<{
  model: ModelRecord | null
}>()

const emit = defineEmits<{
  saved: []
}>()

const editor = createModelAssetEditor({
  adapter: {
    async create(data) {
      await uploadModel(data)
    },
    async update(id, data) {
      await updateModel(id, data)
    },
  },
})

const mode = editor.mode
const isSubmitting = editor.isSubmitting

const weightFileList = shallowRef<UploadUserFile[]>([])
const modelFileList = shallowRef<UploadUserFile[]>([])

function setFileList(slot: AssetSlotName, files: UploadUserFile[]): void {
  if (slot === 'weight') {
    weightFileList.value = files
    return
  }
  modelFileList.value = files
}

function handleFileChange(slot: AssetSlotName, file: UploadFile): void {
  if (file.raw === undefined) {
    editor.clearFile(slot)
    setFileList(slot, [])
    return
  }

  const accepted = editor.selectFile(slot, file.raw)
  setFileList(slot, accepted ? [file] : [])
}

function handleFileRemove(slot: AssetSlotName): void {
  editor.clearFile(slot)
  setFileList(slot, [])
}

function handleUploadExceed(): void {
  ElMessage.warning('每项仅允许上传 1 个文件')
}

async function handleSubmit(): Promise<void> {
  const saved = await editor.submit().catch(() => false)
  if (!saved) return
  ElMessage.success(editor.mode.value === 'create' ? '上传成功' : '更新成功')
  editor.close()
  visible.value = false
  emit('saved')
}

function handleCancel(): void {
  if (!editor.close()) return
  visible.value = false
}

function handleBeforeClose(done: () => void): void {
  if (!editor.close()) return
  done()
}

watch(
  [visible, () => props.model],
  ([isVisible]) => {
    if (isVisible) {
      editor.open(props.model)
      weightFileList.value = []
      modelFileList.value = []
      return
    }
    editor.close()
  },
  { immediate: true },
)
</script>

<template>
  <el-dialog
    v-model="visible"
    :title="mode === 'create' ? '上传模型' : '编辑模型'"
    width="560px"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    :before-close="handleBeforeClose"
  >
    <el-form
      :model="editor.draft"
      label-width="100px"
      class="model-form"
    >
      <el-form-item
        label="模型名称"
        required
        :error="editor.errors.model_name"
      >
        <el-input
          v-model="editor.draft.model_name"
          placeholder="请输入模型名称"
          autocomplete="off"
        />
      </el-form-item>
      <el-form-item
        label="模型类型"
        required
        :error="editor.errors.model_type"
      >
        <el-select
          v-model="editor.draft.model_type"
          placeholder="请选择模型类型"
        >
          <el-option
            v-for="option in MODEL_TYPE_OPTIONS"
            :key="option.value"
            :label="option.label"
            :value="option.value"
          />
        </el-select>
      </el-form-item>
      <el-form-item
        label="模型框架"
        required
        :error="editor.errors.framework"
      >
        <el-select
          v-model="editor.draft.framework"
          placeholder="请选择模型框架"
        >
          <el-option
            v-for="option in FRAMEWORK_OPTIONS"
            :key="option"
            :label="option"
            :value="option"
          />
        </el-select>
      </el-form-item>
      <el-form-item
        label="模型权重"
        :required="mode === 'create'"
        :error="editor.errors.weight"
      >
        <div
          v-if="editor.weight.currentName"
          class="current-file"
        >
          当前文件：{{ editor.weight.currentName }}
        </div>
        <el-upload
          v-model:file-list="weightFileList"
          class="upload-demo"
          action="#"
          :auto-upload="false"
          :limit="1"
          :accept="WEIGHT_FILE_ACCEPT"
          @change="handleFileChange('weight', $event)"
          @remove="handleFileRemove('weight')"
          @exceed="handleUploadExceed"
        >
          <el-button type="primary">
            {{ mode === 'create' ? '上传权重文件' : '替换权重文件' }}
          </el-button>
        </el-upload>
      </el-form-item>
      <el-form-item
        label="模型文件"
        :required="mode === 'create'"
        :error="editor.errors.model_file"
      >
        <div
          v-if="editor.modelFile.currentName"
          class="current-file"
        >
          当前文件：{{ editor.modelFile.currentName }}
        </div>
        <el-upload
          v-model:file-list="modelFileList"
          class="upload-demo"
          action="#"
          :auto-upload="false"
          :limit="1"
          :accept="MODEL_FILE_ACCEPT"
          @change="handleFileChange('model_file', $event)"
          @remove="handleFileRemove('model_file')"
          @exceed="handleUploadExceed"
        >
          <el-button type="primary">
            {{ mode === 'create' ? '上传模型文件' : '替换模型文件' }}
          </el-button>
        </el-upload>
      </el-form-item>
      <el-form-item
        label="模型描述"
        :required="mode === 'create'"
        :error="editor.errors.description"
      >
        <el-input
          v-model="editor.draft.description"
          type="textarea"
          :rows="3"
          maxlength="200"
          show-word-limit
          placeholder="请输入模型描述"
        />
      </el-form-item>
    </el-form>
    <template #footer>
      <div class="dialog-footer">
        <el-button
          :disabled="isSubmitting"
          @click="handleCancel"
        >
          取消
        </el-button>
        <el-button
          type="primary"
          :loading="isSubmitting"
          :disabled="isSubmitting"
          @click="handleSubmit"
        >
          确认
        </el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.model-form :deep(.el-select) {
  width: 100%;
}

.upload-demo {
  width: 100%;
}

.current-file {
  margin-bottom: 6px;
  color: #909399;
  font-size: 12px;
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}
</style>
