<script setup lang="ts">
import { reactive, shallowRef } from 'vue'
import { isAxiosError } from 'axios'
import { uploadModelPackage } from '@/api/model/catalog'
import type { ModelRecord, ModelUploadResult } from '@/types/model/catalog'
import { getApiErrorMessage } from '@/utils/http/apiError'
import { normalizeModelMetadata } from '../modelMetadata'
import ModelPackagingGuide from './ModelPackagingGuide.vue'

const props = defineProps<{ model: ModelRecord | null; canManage: boolean }>()
const emit = defineEmits<{ close: []; uploaded: []; forbidden: []; status: [result: ModelUploadResult] }>()
const draft = reactive({ name: '', description: '', tags: '' })
const file = shallowRef<File | null>(null)
const uploading = shallowRef(false)
const error = shallowRef<string | null>(null)
const result = shallowRef<ModelUploadResult | null>(null)
const showPackagingGuide = shallowRef(false)

function selectFile(event: Event): void {
  const input = event.target as HTMLInputElement
  file.value = input.files === null || input.files.length === 0 ? null : input.files[0]
  error.value = null
}

function close(): void {
  if (!uploading.value) emit('close')
}

async function upload(): Promise<void> {
  if (uploading.value || !props.canManage || result.value !== null) return
  if (file.value === null) {
    error.value = '请选择模型 ZIP 文件'
    return
  }
  const data = new FormData()
  data.append('file', file.value)
  if (props.model === null) {
    const validation = normalizeModelMetadata(draft)
    if (!validation.valid) {
      error.value = validation.error
      return
    }
    data.append('model_name', validation.metadata.model_name)
    data.append('description', validation.metadata.description)
    data.append('tags', JSON.stringify(validation.metadata.tags))
  } else {
    data.append('model_id', String(props.model.id))
  }
  uploading.value = true
  error.value = null
  try {
    result.value = await uploadModelPackage(data)
    emit('uploaded')
  } catch (cause) {
    error.value = getApiErrorMessage(cause, '上传失败，请重试')
    if (isAxiosError(cause) && cause.response !== undefined && cause.response.status === 403) emit('forbidden')
  } finally {
    uploading.value = false
  }
}
</script>

<template>
  <el-dialog
    :model-value="true"
    :title="model === null ? '上传新模型' : '追加模型版本'"
    width="560px"
    :close-on-click-modal="false"
    :close-on-press-escape="!uploading"
    :show-close="!uploading"
    @update:model-value="close"
  >
    <div
      v-if="result !== null"
      role="status"
    >
      <p>上传完成：版本 {{ result.version }} 已接收，等待后续处理。</p>
      <p>后台 Worker 异步执行构建与验证；技术可用和业务可调用分别判断。</p>
      <el-button @click="emit('status', result)">
        查看构建状态
      </el-button>
    </div>
    <el-form
      v-else
      label-width="90px"
      @submit.prevent="upload"
    >
      <template v-if="model === null">
        <el-form-item
          label="名称"
          required
        >
          <el-input
            v-model="draft.name"
            aria-label="模型名称"
            :maxlength="40"
            :disabled="uploading || !canManage"
          />
        </el-form-item>
        <el-form-item label="描述">
          <el-input
            v-model="draft.description"
            aria-label="模型描述"
            type="textarea"
            :maxlength="200"
            :disabled="uploading || !canManage"
          />
        </el-form-item>
        <el-form-item label="标签">
          <el-input
            v-model="draft.tags"
            aria-label="模型标签"
            placeholder="多个标签以逗号分隔"
            :disabled="uploading || !canManage"
          />
        </el-form-item>
      </template>
      <p v-else>
        为 {{ model.model_name }} 追加版本
      </p>
      <el-form-item
        label="模型包"
        required
      >
        <input
          class="package-file"
          type="file"
          accept=".zip,application/zip"
          aria-label="模型 ZIP 文件"
          :disabled="uploading || !canManage"
          @change="selectFile"
        >
        <el-button
          link
          type="primary"
          :aria-expanded="showPackagingGuide"
          @click="showPackagingGuide = !showPackagingGuide"
        >
          打包说明
        </el-button>
      </el-form-item>
      <ModelPackagingGuide v-if="showPackagingGuide" />
      <p class="upload-hint">
        请选择包含 manifest.yml 和 environment.yml 的 ZIP 文件，模型类型和版本号以包内声明为准。
      </p>
      <p
        v-if="uploading"
        role="status"
      >
        正在上传模型包，请稍候…
      </p>
    </el-form>
    <p
      v-if="error !== null"
      role="alert"
      class="upload-error"
    >
      {{ error }}
    </p>
    <template #footer>
      <el-button
        :disabled="uploading"
        @click="close"
      >
        {{ result === null ? '取消' : '完成' }}
      </el-button>
      <el-button
        v-if="result === null"
        type="primary"
        :loading="uploading"
        :disabled="uploading || !canManage"
        @click="upload"
      >
        {{ error === null ? '开始上传' : '重试上传' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.package-file { width: 260px; max-width: 100%; }
.upload-hint { color: #667085; }
.upload-error { color: #b42318; }
</style>
