<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { ElMessageBox } from 'element-plus'
import ModelInputRequirements from '@/components/model/ModelInputRequirements.vue'
import type { ManagedModelVersionSummary, ModelLifecycleAction, ModelValidationStatus } from '@/types/model/catalog'
import { useModelVersions } from '../modelVersions'
import { modelVersionStatus, usageStatusLabel, validationStatusLabel } from '../modelVersionStatus'

const props = defineProps<{ modelId: number; modelName: string; canManage: boolean; initialVersionId?: number | undefined }>()
const emit = defineEmits<{ close: []; forbidden: []; changed: [] }>()
const { productionVersionId, changing, changeProduction, versions, showManagement, selected, validationFailureCode, error, loading, retrying, canRetry, needsStatusCheck, refresh, retry, select } =
  useModelVersions(props.modelId, () => props.canManage, () => emit('forbidden'), () => emit('changed'), props.initialVersionId)
const selectedVersion = computed(() => selected.value !== undefined && 'usage_status' in selected.value ? selected.value : null)
const internalFailures = ['WORKER_ERROR', 'CLEANUP_FAILED', 'ENGINE_ERROR', 'ENGINE_TIMEOUT', 'BUILD_POLICY']
const internalFailure = computed(() => validationFailureCode.value !== null && internalFailures.includes(validationFailureCode.value))
const failureReason = computed(() => {
  if (internalFailure.value) return '服务器出现问题，请联系开发人员。'
  switch (validationFailureCode.value) {
  case 'TIMEOUT': return '模型验证超时。'
  case 'OOM': return '验证时内存不足。'
  case 'GPU_UNAVAILABLE': return '平台暂时没有可用的显卡。'
  case 'WORKER_INTERRUPTED': return '模型验证中断。'
  case 'NONZERO_EXIT': return '模型运行中途退出。'
  case 'IMAGE_MISSING':
  case 'IMAGE_CHANGED': return '平台暂时无法提供该模型的运行环境，请联系开发人员。'
  case 'ASSET_CHANGED': return '平台保存的模型文件与上传时不一致，请联系开发人员。'
  case 'ENVIRONMENT_NOT_APPROVED': return '模型包的运行要求与平台环境不匹配，请联系模型提供方核对。'
  case 'RESOURCE_POLICY': return '模型所需的资源超出平台上限，请联系模型提供方核对。'
  case 'OUTPUT_MISSING': return '模型未生成验证所需的结果图，请联系模型提供方检查。'
  case 'OUTPUT_INVALID':
  case 'SPATIAL_METADATA_MISMATCH':
  case 'CLASS_OUT_OF_RANGE': return '模型生成的结果图无法读取或不符合要求，请联系模型提供方检查。'
  case 'ALIGNMENT_VALIDATION_FAILED':
  case 'NO_SPATIAL_OVERLAP':
  case 'NO_COMMON_VALID_PIXELS':
  case 'SAME_GRID_REQUIRED': return '模型未能按要求处理两期测试影像，请联系模型提供方检查。'
  default: return '暂时无法确认失败原因。'
  }
})
const confirming = shallowRef(false)
const lockClose = computed(() => changing.value || confirming.value)
const actionDisabled = computed(() => loading.value || retrying.value || lockClose.value || needsStatusCheck.value)
const actionLabels: Record<ModelLifecycleAction, string> = {
  set_current: '设为当前版本',
  offline: '停用版本',
  restore: '恢复为当前版本',
}

async function confirmVersionChange(version: ManagedModelVersionSummary, action: ModelLifecycleAction): Promise<void> {
  if (!showManagement.value || actionDisabled.value) return
  const label = actionLabels[action]
  const history = '已受理任务和历史结果保留原版本。'
  const current = versions.value.find(item => item.id === productionVersionId.value)
  const effects: Record<ModelLifecycleAction, string> = {
    set_current: `确认后，新任务将使用 ${version.version}。${current === undefined ? '' : `原版本 ${current.version} 符合条件时仍可重试原任务。`}`,
    offline: `停用 ${version.version} 后，该版本的失败任务暂时无法重试。${
      current === undefined || current.id === version.id
        ? '暂时不能用此模型新建任务，直到手动启用或恢复一个版本。'
        : `新任务继续使用当前版本 ${current.version}。`
    }`,
    restore: `文件完整且原验证仍有效时，${version.version} 将恢复为当前版本，供新任务使用，并允许符合条件的原任务手动重试。`,
  }
  confirming.value = true
  try {
    await ElMessageBox.confirm(`${effects[action]}${history}`, label, {
      type: 'warning', confirmButtonText: label, cancelButtonText: '取消',
    })
  } catch (reason) {
    if (reason === 'cancel' || reason === 'close') return
    throw reason
  } finally {
    confirming.value = false
  }
  await changeProduction(version.id, action)
}

function beforeClose(done: () => void): void {
  if (!lockClose.value) done()
}
</script>

<template>
  <el-dialog
    :model-value="true"
    :title="modelName ? `${modelName} · 版本状态` : '模型版本状态'"
    width="800px"
    :show-close="!lockClose"
    :close-on-click-modal="!lockClose"
    :close-on-press-escape="!lockClose"
    :before-close="beforeClose"
    @update:model-value="!lockClose && emit('close')"
  >
    <p v-if="showManagement">
      模型通过验证后，需手动设为当前版本，新任务才能使用。
    </p>
    <p
      v-if="changing"
      role="status"
    >
      正在提交版本操作，请保留此页面。
    </p>
    <p
      v-if="error !== null"
      role="alert"
      class="version-error"
    >
      {{ error }}
    </p>
    <div v-loading="loading">
      <p v-if="!loading && !versions.some(version => version.availability === 'AVAILABLE')">
        当前没有可用版本，暂时不能用此模型新建任务。
      </p>
      <el-empty
        v-if="versions.length === 0 && !loading"
        description="暂无模型版本"
      />
      <el-table :data="versions">
        <el-table-column label="版本">
          <template #default="{ row }">
            {{ row.version }}
            <el-tag
              v-if="row.id === productionVersionId"
              type="success"
            >
              当前版本
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column
          v-if="showManagement"
          label="验证状态"
        >
          <template #default="{ row }">
            {{ validationStatusLabel[row.validation_status as ModelValidationStatus] }}
          </template>
        </el-table-column>
        <el-table-column
          v-if="showManagement"
          label="使用状态"
        >
          <template #default="{ row }">
            {{ usageStatusLabel(row) }}
          </template>
        </el-table-column>
        <el-table-column
          v-else
          label="输入要求"
        >
          <template #default="{ row }">
            <ModelInputRequirements :version="row" />
          </template>
        </el-table-column>
        <el-table-column
          v-if="showManagement"
          label="版本操作"
          width="230"
        >
          <template #default="{ row }">
            <div class="version-actions">
              <el-button
                v-for="action in row.allowed_actions as ModelLifecycleAction[]"
                :key="action"
                size="small"
                :disabled="actionDisabled"
                @click="confirmVersionChange(row, action)"
              >
                {{ actionLabels[action] }}
              </el-button>
            </div>
          </template>
        </el-table-column>
        <el-table-column
          v-if="showManagement"
          label="进度查看"
        >
          <template #default="{ row }">
            <el-button
              :disabled="loading || retrying || lockClose"
              @click="select(row.id)"
            >
              {{ selectedVersion?.id === row.id ? '正在查看' : '查看进度' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <section
        v-if="showManagement && selectedVersion !== null"
        class="version-overview"
      >
        <h3>版本 {{ selectedVersion.version }}</h3>
        <p v-if="selectedVersion.validation_status === 'PASSED'">
          已用测试影像通过运行验证。识别精度需另行评估。
        </p>
        <p v-else-if="selectedVersion.status === 'UPLOADING'">
          模型包已收到，正在排队。轮到后系统会自动开始准备运行环境。
        </p>
        <p v-else-if="selectedVersion.status === 'VALIDATING'">
          正在用测试影像检查模型能否正常运行。
        </p>
        <p v-else>
          {{ modelVersionStatus[selectedVersion.status] }}。
        </p>
        <p v-if="selectedVersion.usage_status === 'CURRENT'">
          {{ selectedVersion.availability === 'AVAILABLE' ? '当前使用，新任务将使用此版本。' : '这是当前版本，暂时无法接收新任务。请联系开发人员。' }}
        </p>
        <p v-else-if="selectedVersion.usage_status === 'OFFLINE'">
          此版本已停用。需要再次使用时，可点“恢复为当前版本”。
        </p>
        <p v-else-if="selectedVersion.validation_status === 'PASSED'">
          此版本尚未启用。需要用于新任务时，可点“设为当前版本”。
        </p>
        <p
          v-if="selectedVersion.validation_status === 'FAILED'"
          class="version-error"
        >
          {{ failureReason }}
        </p>
        <p v-if="selectedVersion.validation_status === 'FAILED' && !internalFailure">
          {{ canRetry && !needsStatusCheck ? '可点“重新验证”再次检查原模型包。' : '暂时无法重新验证，请点“刷新状态”确认。' }}
        </p>
      </section>
    </div>
    <template #footer>
      <el-button
        :disabled="loading || retrying || lockClose"
        @click="refresh"
      >
        刷新状态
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
        :disabled="lockClose"
        @click="!lockClose && emit('close')"
      >
        关闭
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.version-error {
  color: #b42318;
}

.version-actions {
  display: flex;
  gap: 8px;
}

.version-actions .el-button {
  margin-left: 0;
}

.version-overview {
  margin-top: 20px;
}
</style>
