<script setup lang="ts">
import { onScopeDispose, reactive, shallowRef } from 'vue'
import { getModelList, getModelVersions, uploadModelPackage } from '@/api/model/catalog'
import type { ModelRecord, ModelUploadResult, ModelVersionSummary } from '@/types/model/catalog'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import { normalizeModelMetadata } from '../modelMetadata'
import { modelVersionStatus } from '../modelVersionStatus'
import ModelPackagingGuide from './ModelPackagingGuide.vue'

const props = defineProps<{ model: ModelRecord | null; canManage: boolean }>()
const emit = defineEmits<{ close: []; uploaded: []; forbidden: []; recheckCatalog: []; status: [result: ModelUploadResult] }>()
const draft = reactive({ name: '', description: '', tags: '' })
const file = shallowRef<File | null>(null)
const uploading = shallowRef(false)
type UploadField = 'model_name' | 'description' | 'tags' | 'file'
const error = shallowRef<{ field?: UploadField; message: string } | null>(null)
const result = shallowRef<ModelUploadResult | null>(null)
const showPackagingGuide = shallowRef(false)
const checkPageSize = 20
type VersionCheck = { id: number; name: string; versions: ModelVersionSummary[] }
const verification = shallowRef<null | { status: 'pending' | 'loading' } | { status: 'error'; message: string }
  | { status: 'ready'; results: VersionCheck[]; total: number; page: number }>(null)
let active = true
let hadUncertainUpload = false
onScopeDispose(() => { active = false })

function selectFile(event: Event): void {
  const input = event.target as HTMLInputElement
  file.value = input.files === null || input.files.length === 0 ? null : input.files[0]
  error.value = null
}

function close(): void {
  if (uploading.value) return
  if (hadUncertainUpload) emit('recheckCatalog')
  emit('close')
}

function fieldError(field: UploadField): string | undefined {
  return error.value?.field === field ? error.value.message : undefined
}

async function checkUploadedVersion(page = 1): Promise<void> {
  if (verification.value === null || verification.value.status === 'loading') return
  verification.value = { status: 'loading' }
  try {
    const model = props.model
    const name = model === null ? draft.name.trim() : model.model_name
    const list = model === null
      ? await getModelList({ page, pageSize: checkPageSize, keyword: name })
      : { items: [model], total: 1 }
    if (!active) return
    const models = list.items.filter(item => item.model_name === name)
    const results = await Promise.all(models.map(async model => ({
      id: model.id,
      name: model.model_name,
      versions: (await getModelVersions(model.id)).items,
    })))
    if (active) verification.value = { status: 'ready', results, total: list.total, page }
  } catch (cause) {
    if (!active) return
    const failure = getRequestError(cause, '暂时无法读取版本状态。')
    if (failure.notified || failure.kind === 'cancelled') return
    verification.value = { status: 'error', message: failure.message }
    if (failure.status === 403) emit('forbidden')
  }
}

function resumeAfterVerification(): void {
  if (verification.value?.status !== 'ready') return
  verification.value = null
  error.value = null
}

async function upload(): Promise<void> {
  if (uploading.value || !props.canManage || result.value !== null || verification.value !== null) return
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
    const failure = getRequestError(cause, '模型包上传失败，请稍后点“重试上传”。', 'upload')
    if (failure.notified || failure.kind === 'cancelled') return
    const missing = failure.data?.missing_items?.filter(item => typeof item === 'string') ?? []
    const field = failure.data?.field
    if (missing.length > 0) {
      error.value = { field: 'file', message: `模型包缺少 ${missing.join('、')}。已填信息仍保留，请按路径补齐后重新打包上传。manifest.yml 和 environment.yml 须放在 ZIP 最外层。` }
    } else if (isWriteOutcomeUnconfirmed(failure) || (failure.status !== undefined && failure.status >= 500)) {
      const reason = failure.kind === 'server' ? `${failure.message}。` : ''
      hadUncertainUpload = true
      verification.value = { status: 'pending' }
      error.value = {
        message: failure.kind === 'network'
          ? '网络已断开，暂时无法确认模型包是否已上传。填写的内容和模型包都还在。网络恢复后，请先点“查看版本状态”核对。'
          : `${reason}暂时无法确认模型包是否已上传。填写的内容和模型包都还在，请先点“查看版本状态”核对。`,
      }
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
      <p>已收到版本 {{ result.version }}，请点“查看构建状态”了解进度。</p>
      <p>系统会自动准备运行环境并验证模型。可以关闭窗口，稍后在模型仓库的“业务能力”栏查看支持的任务。</p>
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
            :disabled="uploading || !canManage || verification !== null"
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
            :disabled="uploading || !canManage || verification !== null"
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
            :disabled="uploading || !canManage || verification !== null"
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
          :disabled="uploading || !canManage || verification !== null"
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
        请选择最外层包含 manifest.yml 和 environment.yml 的 ZIP。模型类型和版本号以 manifest.yml 为准。
      </p>
      <p
        v-if="uploading"
        role="status"
      >
        正在上传模型包，请暂时留在本页。
      </p>
    </el-form>
    <p
      v-if="error !== null && error.field === undefined && (verification === null || verification.status === 'pending' || verification.status === 'loading')"
      role="alert"
      class="upload-error"
    >
      {{ error.message }}
    </p>
    <p
      v-if="verification?.status === 'error'"
      role="alert"
      class="upload-error"
    >
      {{ verification.message }} 填写的内容和模型包都还在，稍后可再点“查看版本状态”。
    </p>
    <section
      v-if="verification?.status === 'ready'"
      aria-label="版本状态查询结果"
    >
      <p v-if="verification.total > checkPageSize">
        匹配的模型较多，请逐页核对同名模型的版本。
      </p>
      <p v-else-if="verification.results.length === 0">
        暂未查到同名模型，刚提交的版本可能还在处理。请稍后再查，先不要重复上传。
      </p>
      <p v-else>
        以下是系统查到的版本，请与模型包的版本号核对。如果已经保存，直接关闭窗口即可。
      </p>
      <div
        v-for="check in verification.results"
        :key="check.id"
      >
        <strong>{{ check.name }}</strong>
        <ul v-if="check.versions.length > 0">
          <li
            v-for="version in check.versions"
            :key="version.id"
          >
            {{ version.version }} · {{ modelVersionStatus[version.status] }}
          </li>
        </ul>
        <p v-else>
          暂未查到这个版本，请稍后再查，先不要重复上传。
        </p>
      </div>
      <el-pagination
        v-if="verification.total > checkPageSize"
        layout="prev, pager, next"
        :current-page="verification.page"
        :page-size="checkPageSize"
        :total="verification.total"
        @current-change="checkUploadedVersion"
      />
    </section>
    <template #footer>
      <el-button
        :disabled="uploading"
        @click="close"
      >
        {{ verification !== null ? '关闭' : result === null ? '取消' : '完成' }}
      </el-button>
      <el-button
        v-if="result === null && verification === null"
        type="primary"
        :loading="uploading"
        :disabled="uploading || !canManage"
        @click="upload"
      >
        {{ error === null ? '开始上传' : '重试上传' }}
      </el-button>
      <el-button
        v-if="verification?.status === 'ready'"
        @click="resumeAfterVerification"
      >
        确认版本未保存，返回表单
      </el-button>
      <el-button
        v-if="verification !== null"
        type="primary"
        :loading="verification.status === 'loading'"
        @click="checkUploadedVersion()"
      >
        查看版本状态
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
