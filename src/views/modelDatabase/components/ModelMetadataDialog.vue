<script setup lang="ts">
import { reactive, shallowRef } from 'vue'
import { ElMessage } from 'element-plus'
import { updateModel } from '@/api/model'
import type { ModelRecord } from '@/types/model'
import { getApiErrorMessage } from '@/utils/apiError'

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
  const name = draft.name.trim()
  const tags = [...new Set(draft.tags.split(/[,，]/).map(tag => tag.trim()).filter(tag => tag.length > 0))]
  if (name.length < 2 || name.length > 40) {
    error.value = '模型名称长度为 2 到 40 个字符'
    return
  }
  if (draft.description.length > 200 || tags.length > 20 || tags.some(tag => tag.length > 40)) {
    error.value = '描述不超过 200 字；最多 20 个标签，每个标签不超过 40 字'
    return
  }
  saving.value = true
  error.value = null
  try {
    await updateModel(props.model.id, { model_name: name, description: draft.description, tags })
    ElMessage.success('目录信息已更新')
    emit('saved')
  } catch (cause) {
    error.value = getApiErrorMessage(cause, '保存目录信息失败')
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
