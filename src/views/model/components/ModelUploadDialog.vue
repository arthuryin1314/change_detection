<script setup lang="ts">
import { onScopeDispose, reactive, shallowRef } from 'vue'
import { uploadModelPackage } from '@/api/model/catalog'
import type { ModelRecord, ModelUploadResult } from '@/types/model/catalog'
import { getRequestError } from '@/utils/http/apiError'
import { normalizeModelMetadata } from '../modelMetadata'
import ModelPackagingGuide from './ModelPackagingGuide.vue'

const props = defineProps<{ model: ModelRecord | null; canManage: boolean }>()
const emit = defineEmits<{ close: []; uploaded: []; forbidden: []; status: [result: ModelUploadResult] }>()
const draft = reactive({ name: '', description: '', tags: '' })
const file = shallowRef<File | null>(null)
const uploading = shallowRef(false)
type UploadField = 'model_name' | 'description' | 'tags' | 'file'
const error = shallowRef<{ field?: UploadField; message: string } | null>(null)
const result = shallowRef<ModelUploadResult | null>(null)
const showPackagingGuide = shallowRef(false)
let active = true
onScopeDispose(() => { active = false })

function selectFile(event: Event): void {
  const input = event.target as HTMLInputElement
  file.value = input.files === null || input.files.length === 0 ? null : input.files[0]
  error.value = null
}

function close(): void {
  if (!uploading.value) emit('close')
}

function fieldError(field: UploadField): string | undefined {
  return error.value?.field === field ? error.value.message : undefined
}

async function upload(): Promise<void> {
  if (uploading.value || !props.canManage || result.value !== null) return
  if (file.value === null) {
    error.value = { field: 'file', message: '请选择模型 ZIP 文件' }
    return
  }
  const data = new FormData()
  data.append('file', file.value)
  if (props.model === null) {
    const validation = normalizeModelMetadata(draft)
    if (!validation.valid) {
      error.value = { field: validation.field, message: validation.error }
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
    const uploaded = await uploadModelPackage(data)
    if (!active) return
    result.value = uploaded
    emit('uploaded')
  } catch (cause) {
    if (!active) return
    const failure = getRequestError(cause, '暂时无法上传模型包，请稍后再试。', 'upload')
    if (failure.notified || failure.kind === 'cancelled') return
    const missing = failure.data?.missing_items?.filter(item => typeof item === 'string') ?? []
    const field = failure.data?.field
    if (missing.length > 0) {
      error.value = { field: 'file', message: `模型包缺少 ${missing.join('、')}。名称等信息已保留，请补齐文件后重新打包，再选择 ZIP 上传。` }
    } else if (['network', 'timeout', 'gateway', 'invalid-response', 'server'].includes(failure.kind) || (failure.status !== undefined && failure.status >= 500)) {
      const reason = failure.kind === 'server' ? `${failure.message}。` : ''
      const network = failure.kind === 'network' ? '网络连接中断。' : ''
      error.value = { message: `${reason}${network}上传结果还未确认，已保留填写内容和选中的模型包。请先查看模型目录确认是否已上传。` }
    } else if (field === 'file' || (props.model === null && (field === 'model_name' || field === 'description' || field === 'tags'))) {
      error.value = { field, message: failure.message }
    } else {
      error.value = { message: failure.message }
    }
    if (failure.status === 403) emit('forbidden')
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
      class="model-upload-form"
      label-width="90px"
      @submit.prevent="upload"
    >
      <template v-if="model === null">
        <el-form-item
          label="名称"
          :error="fieldError('model_name')"
          required
        >
          <el-input
            v-model="draft.name"
            aria-label="模型名称"
            :aria-invalid="fieldError('model_name') !== undefined"
            :maxlength="40"
            :disabled="uploading || !canManage"
          />
        </el-form-item>
        <el-form-item
          label="描述"
          :error="fieldError('description')"
        >
          <el-input
            v-model="draft.description"
            aria-label="模型描述"
            :aria-invalid="fieldError('description') !== undefined"
            type="textarea"
            :maxlength="200"
            :disabled="uploading || !canManage"
          />
        </el-form-item>
        <el-form-item
          label="标签"
          :error="fieldError('tags')"
        >
          <el-input
            v-model="draft.tags"
            aria-label="模型标签"
            :aria-invalid="fieldError('tags') !== undefined"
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
        :error="fieldError('file')"
        required
      >
        <input
          class="package-file"
          type="file"
          accept=".zip,application/zip"
          aria-label="模型 ZIP 文件"
          :aria-invalid="fieldError('file') !== undefined"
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
      v-if="error !== null && error.field === undefined"
      role="alert"
      class="upload-error"
    >
      {{ error.message }}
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
.model-upload-form :deep(.el-form-item__error) {
  position: static;
  width: 100%;
}
.package-file { width: 260px; max-width: 100%; }
.upload-hint { color: #667085; }
.upload-error { color: #b42318; }
</style>
