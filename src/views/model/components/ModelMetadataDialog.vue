<script setup lang="ts">
import { reactive, shallowRef } from 'vue'
import { ElMessage } from 'element-plus'
import { updateModel } from '@/api/model/catalog'
import type { ModelRecord } from '@/types/model/catalog'
import { getRequestError, isWriteOutcomeUnconfirmed } from '@/utils/http/apiError'
import { normalizeModelMetadata } from '../modelMetadata'

const props = defineProps<{ model: ModelRecord }>()
const emit = defineEmits<{ close: []; saved: [] }>()
const draft = reactive({
  name: props.model.model_name,
  description: props.model.description === null ? '' : props.model.description,
  tags: props.model.tags.join(', '),
})
const saving = shallowRef(false)
const error = shallowRef<string | null>(null)

function close(): void {
  if (!saving.value) emit('close')
}

async function save(): Promise<void> {
  if (saving.value) return
  const validation = normalizeModelMetadata(draft)
  if (!validation.valid) {
    error.value = validation.error
    return
  }
  saving.value = true
  error.value = null
  try {
    await updateModel(props.model.id, validation.metadata)
    ElMessage.success('目录信息已更新')
    emit('saved')
  } catch (cause) {
    const failure = getRequestError(cause, '暂时无法保存目录信息，请稍后再试。')
    if (failure.notified || failure.kind === 'cancelled') return
    const reason = failure.kind === 'server' ? `${failure.message}。` : ''
    error.value = isWriteOutcomeUnconfirmed(failure)
      ? `${reason}暂时无法确认目录信息是否已保存。填写内容仍在本页，可以关闭窗口，到模型仓库按填写的名称核对。`
      : failure.message
  } finally {
    saving.value = false
  }
}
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
    <el-form
      label-width="80px"
      @submit.prevent="save"
    >
      <el-form-item
        label="名称"
        required
      >
        <el-input
          v-model="draft.name"
          aria-label="模型名称"
          :maxlength="40"
          :disabled="saving"
        />
      </el-form-item>
      <el-form-item label="描述">
        <el-input
          v-model="draft.description"
          aria-label="模型描述"
          type="textarea"
          :rows="3"
          :maxlength="200"
          :disabled="saving"
        />
      </el-form-item>
      <el-form-item label="标签">
        <el-input
          v-model="draft.tags"
          aria-label="模型标签"
          placeholder="多个标签以逗号分隔"
          :disabled="saving"
        />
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
        保存
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.save-error { color: #b42318; }
</style>
