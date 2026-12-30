<script setup lang="ts">
import { computed, watch } from 'vue'
import type { ModelUploadResult } from '@/types/model/catalog'
import { useModelVersions } from '../modelVersions'
import { usageStatusDescription, validationPassedDescription } from '../modelVersionStatus'
import ModelValidationProgress from './ModelValidationProgress.vue'

const props = defineProps<{ receipt: ModelUploadResult; modelName: string; canManage: boolean; uploadElapsed?: number | undefined }>()
const emit = defineEmits<{ forbidden: []; changed: []; status: []; close: []; busy: [locked: boolean] }>()
const {
  managedSelected, canRetry, retrying, lockClose, actionDisabled, error, loading, refresh, confirmVersionChange, retry,
} = useModelVersions(props.receipt.model_id, () => props.canManage, () => emit('forbidden'), () => emit('changed'), props.receipt.version_id)
const status = computed(() => managedSelected.value?.status ?? props.receipt.status)
const active = computed(() => ['UPLOADING', 'BUILDING', 'VALIDATING'].includes(status.value))
const usageDescription = computed(() => managedSelected.value === undefined ? undefined : usageStatusDescription(managedSelected.value))
watch(lockClose, locked => emit('busy', locked), { flush: 'sync' })
</script>

<template>
  <section aria-label="已受理的模型版本">
    <h3
      class="accepted-version"
      role="status"
    >
      {{ modelName }}
      <span class="accepted-status">已收到版本 {{ receipt.version }}</span>
    </h3>
    <ModelValidationProgress
      v-if="canManage"
      :status="status"
      :progress="managedSelected?.validation_progress"
      :upload-elapsed="uploadElapsed"
    />
    <p v-if="active && canManage">
      可以关闭窗口。稍后在「版本状态」查看进度，验证结果将通过铃铛通知。
    </p>
    <p v-else-if="managedSelected?.validation_status === 'PASSED'">
      {{ validationPassedDescription }}
    </p>
    <p v-if="usageDescription">
      {{ usageDescription }}
    </p>
    <p
      v-if="error !== null"
      role="alert"
      class="validation-error"
    >
      {{ error }}
    </p>
    <div class="validation-actions">
      <el-button
        v-if="error !== null && canManage"
        :disabled="loading"
        @click="refresh"
      >
        刷新状态
      </el-button>
      <el-button
        :disabled="lockClose"
        @click="emit('status')"
      >
        查看版本状态
      </el-button>
      <el-button
        :type="active && canManage ? 'primary' : 'default'"
        :disabled="lockClose"
        @click="emit('close')"
      >
        {{ active && canManage ? '后台继续' : '关闭' }}
      </el-button>
      <el-button
        v-if="canRetry"
        type="primary"
        :disabled="actionDisabled"
        :loading="retrying"
        @click="retry"
      >
        重新验证
      </el-button>
      <el-button
        v-if="managedSelected?.allowed_actions.includes('set_current')"
        type="primary"
        :disabled="actionDisabled"
        @click="confirmVersionChange(managedSelected, 'set_current')"
      >
        设为当前版本
      </el-button>
    </div>
  </section>
</template>

<style scoped>
.accepted-version {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px 12px;
  margin: 0 0 18px;
  color: var(--el-text-color-primary);
  overflow-wrap: anywhere;
}

.accepted-status {
  color: var(--el-text-color-secondary);
  font-size: 14px;
  font-weight: 400;
}

.validation-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

.validation-actions .el-button {
  margin-left: 0;
}

.validation-error {
  color: #b42318;
}
</style>
