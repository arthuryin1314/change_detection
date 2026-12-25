<script setup lang="ts">
import { computed, onBeforeUnmount, onDeactivated, reactive, shallowRef, watch } from 'vue'
import { ElMessage } from 'element-plus'
import type { ModelMetadataUpdate, ModelRecord } from '@/types/model/catalog'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import { useUsersStore } from '@/stores/users'
import { modelMetadataLimits, normalizeModelMetadata, type ModelMetadataField } from '../modelMetadata'

const props = defineProps<{ model: ModelRecord; saveMetadata: (id: number, metadata: ModelMetadataUpdate) => Promise<void> }>()
const emit = defineEmits<{ close: [] }>()
const draft = reactive({
  name: props.model.model_name,
  description: props.model.description === null ? '' : props.model.description,
  tags: props.model.tags.join(', '),
})
const saving = shallowRef(false)
const error = shallowRef<string | null>(null)
const showValidation = shallowRef(false)
const serverFieldError = shallowRef<{ field: ModelMetadataField; message: string } | null>(null)
const validation = computed(() => normalizeModelMetadata(draft))
const { nameMin, nameMax, descriptionMax, tagsMax, tagMax } = modelMetadataLimits
const users = useUsersStore()
const sessionVersion = users.sessionVersion
let active = true
const isCurrent = () => active && users.sessionVersion === sessionVersion

function fieldError(field: ModelMetadataField): string {
  const result = validation.value
  if (showValidation.value && !result.valid && result.field === field) return result.error
  return serverFieldError.value?.field === field ? serverFieldError.value.message : ''
}

function clearFieldError(field: ModelMetadataField): void {
  if (serverFieldError.value?.field === field) serverFieldError.value = null
}

function close(): void {
  if (!saving.value) emit('close')
}

async function save(): Promise<void> {
  if (saving.value || !isCurrent()) return
  showValidation.value = true
  error.value = null
  serverFieldError.value = null
  const result = validation.value
  if (!result.valid) return
  saving.value = true
  try {
    await props.saveMetadata(props.model.id, result.metadata)
    if (!isCurrent()) return
    ElMessage.success('目录信息已更新')
    emit('close')
  } catch (cause) {
    if (!isCurrent()) return
    const failure = getRequestError(cause, '目录信息未能保存，请稍后再点“保存”。')
    if (failure.notified || failure.kind === 'cancelled') return
    const field = failure.data?.field?.split('.')[0]
    if (field === 'model_name' || field === 'description' || field === 'tags') {
      serverFieldError.value = { field, message: failure.message }
      return
    }
    const reason = failure.kind === 'server' ? `${failure.message}。` : ''
    error.value = isWriteOutcomeUnconfirmed(failure)
      ? `${reason}暂时无法确认目录信息是否已保存。填写的内容还在，关闭窗口后请到模型仓库按名称核对。`
      : failure.message
  } finally {
    if (isCurrent()) saving.value = false
  }
}

watch(() => draft.name, () => clearFieldError('model_name'))
watch(() => draft.description, () => clearFieldError('description'))
watch(() => draft.tags, () => clearFieldError('tags'))
onBeforeUnmount(() => { active = false })
onDeactivated(() => { active = false })
</script>

<template>
  <el-dialog
    :model-value="true"
    title="编辑目录信息"
    width="520px"
    :close-on-click-modal="false"
    :close-on-press-escape="!saving"
    :show-close="!saving"
    @update:model-value="close"
  >
    <p class="metadata-intro">
      保存后更新模型仓库中的资料，模型版本与运行状态保持原样。取消可返回模型仓库。
    </p>
    <el-form
      label-width="80px"
      @submit.prevent="save"
    >
      <el-form-item
        label="名称"
        required
        :error="fieldError('model_name')"
      >
        <el-input
          v-model="draft.name"
          aria-label="模型名称"
          aria-describedby="model-name-help"
          :disabled="saving"
        />
        <div
          id="model-name-help"
          class="field-help"
        >
          必填，去掉首尾空格后 {{ nameMin }}～{{ nameMax }} 个字符，例如“南通地物识别”。
        </div>
      </el-form-item>
      <el-form-item
        label="描述"
        :error="fieldError('description')"
      >
        <el-input
          v-model="draft.description"
          aria-label="模型描述"
          aria-describedby="model-description-help"
          type="textarea"
          :rows="3"
          :disabled="saving"
        />
        <div
          id="model-description-help"
          class="field-help"
        >
          选填，最多 {{ descriptionMax }} 个字符，例如“识别水体与建设用地”。
        </div>
      </el-form-item>
      <el-form-item
        label="标签"
        :error="fieldError('tags')"
      >
        <el-input
          v-model="draft.tags"
          aria-label="模型标签"
          aria-describedby="model-tags-help"
          :disabled="saving"
        />
        <div
          id="model-tags-help"
          class="field-help"
        >
          选填，最多 {{ tagsMax }} 个，每个 1～{{ tagMax }} 个字符，用逗号分隔，例如“南通, RGB”。
        </div>
      </el-form-item>
    </el-form>
    <p
      v-if="error !== null"
      role="alert"
      class="save-error"
    >
      {{ error }}
    </p>
    <template #footer>
      <el-button
        :disabled="saving"
        @click="close"
      >
        取消
      </el-button>
      <el-button
        type="primary"
        :loading="saving"
        :disabled="saving"
        @click="save"
      >
        {{ saving ? '正在保存…' : '保存' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.metadata-intro {
  margin: 0 0 16px;
}

.field-help {
  flex-basis: 100%;
  color: var(--el-text-color-secondary);
  line-height: 1.5;
  margin-top: 4px;
}

.save-error {
  color: #b42318;
}
</style>
