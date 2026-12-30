<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import type { ModelRecord, ModelUploadResult } from '@/types/model/catalog'
import { useModelUpload } from '../modelUpload'
import ModelPackagingGuide from './ModelPackagingGuide.vue'
import ModelUploadValidation from './ModelUploadValidation.vue'

const props = defineProps<{ model: ModelRecord | null; canManage: boolean; visible: boolean }>()
const emit = defineEmits<{ close: []; uploaded: []; forbidden: []; status: [result: ModelUploadResult, modelName: string] }>()
const {
  draft, file, error, result, checking, transferring, transfer, uploadElapsed, pendingReceipt, full, cancelling,
  canResolve, canReplay, fieldError, checkReceipt, cancelTransfer, replay, selectFile, upload,
} = useModelUpload(props.model, () => props.canManage, () => emit('uploaded'), () => emit('forbidden'))
const showPackagingGuide = shallowRef(false)
const versionActionPending = shallowRef(false)
const lockClose = computed(() => transferring.value || (pendingReceipt.value && props.canManage) || versionActionPending.value)
const formDisabled = computed(() => transferring.value || pendingReceipt.value || !props.canManage)
const modelName = computed(() => props.model?.model_name ?? draft.name.trim())
const percentage = computed(() => {
  if (full.value) return 100
  if (transfer.value.total === undefined || transfer.value.total <= 0) return 0
  return Math.min(99, Math.floor(100 * transfer.value.loaded / transfer.value.total))
})
const formatNumber = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const byteUnits = ['B', 'KB', 'MB', 'GB'] as const
const transferBytes = computed(() => {
  const loaded = `${formatNumber.format(transfer.value.loaded)} B`
  return transfer.value.total === undefined ? loaded : `${loaded} / ${formatNumber.format(transfer.value.total)} B`
})

function formatSize(bytes: number): string {
  const unit = bytes < 1000 ? 0 : Math.min(3, Math.floor(Math.log10(bytes) / 3))
  return `${formatNumber.format(bytes / 1000 ** unit)} ${byteUnits[unit]}`
}

function close(): void {
  if (!lockClose.value) emit('close')
}

function selectPackage(event: Event): void {
  const input = event.target as HTMLInputElement
  selectFile(input.files?.[0] ?? null)
}
</script>

<template>
  <el-dialog
    :model-value="visible"
    :title="model === null ? '上传新模型' : '追加模型版本'"
    width="560px"
    :close-on-click-modal="false"
    :close-on-press-escape="!lockClose"
    :show-close="!lockClose"
    @update:model-value="close"
  >
    <ModelUploadValidation
      v-if="result !== null"
      :receipt="result"
      :model-name="modelName"
      :can-manage="canManage"
      :upload-elapsed="uploadElapsed"
      @changed="emit('uploaded')"
      @forbidden="emit('forbidden')"
      @status="emit('status', result, modelName)"
      @close="close"
      @busy="versionActionPending = $event"
    />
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
            :disabled="formDisabled"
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
            :disabled="formDisabled"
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
            :disabled="formDisabled"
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
          :disabled="formDisabled"
          @change="selectPackage"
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
      <section
        v-if="transferring || pendingReceipt"
        aria-label="模型包传输进度"
      >
        <el-progress
          :percentage="percentage"
          :indeterminate="transferring && transfer.total === undefined"
          :show-text="transfer.total !== undefined"
        />
        <p
          class="upload-hint"
          :title="transferBytes"
        >
          {{ file?.name }} · 已传 {{ formatSize(transfer.loaded) }}
          <template v-if="transfer.total !== undefined">
            / {{ formatSize(transfer.total) }}
          </template>
        </p>
        <p
          v-if="transferring"
          role="status"
        >
          {{ full ? '文件已传完，正在等待服务器确认。请保留此页面。' : '正在上传模型包，请暂时留在本页。' }}
        </p>
      </section>
    </el-form>
    <p
      v-if="error !== null && error.field === undefined"
      role="alert"
      class="upload-error"
    >
      {{ error.message }}
    </p>
    <template
      v-if="result === null"
      #footer
    >
      <el-button
        :disabled="lockClose"
        @click="close"
      >
        取消
      </el-button>
      <el-button
        v-if="!pendingReceipt"
        type="primary"
        :loading="transferring"
        :disabled="transferring || !canManage"
        @click="upload"
      >
        {{ error === null ? '开始上传' : '重试上传' }}
      </el-button>
      <el-button
        v-if="transferring && !full"
        :loading="cancelling"
        @click="cancelTransfer"
      >
        取消传输
      </el-button>
      <template v-if="pendingReceipt && canManage">
        <p
          v-if="canResolve"
          class="upload-hint resolution-hint"
        >
          核实后会打开已受理的版本，或确认本次上传未受理并解锁表单。
        </p>
        <el-button
          v-if="canResolve"
          :disabled="checking"
          @click="checkReceipt(true)"
        >
          核实并结束待确认
        </el-button>
        <el-button
          v-if="canReplay"
          :disabled="checking"
          @click="replay"
        >
          用原编号重试上传
        </el-button>
        <el-button
          type="primary"
          :loading="checking"
          @click="checkReceipt()"
        >
          查看受理结果
        </el-button>
      </template>
    </template>
  </el-dialog>
</template>

<style scoped>
.model-upload-form :deep(.el-form-item__error) {
  position: static;
  width: 100%;
}

.package-file {
  width: 260px;
  max-width: 100%;
}

.upload-hint {
  color: #667085;
}

.upload-error {
  color: #b42318;
}

.resolution-hint {
  margin-top: 0;
}
</style>
