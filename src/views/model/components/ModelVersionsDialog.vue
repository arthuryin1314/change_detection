<script setup lang="ts">
import { computed, shallowRef } from 'vue'
import { ElMessageBox } from 'element-plus'
import ModelInputRequirements from '@/components/model/ModelInputRequirements.vue'
import type { ManagedModelVersionSummary, ModelLifecycleAction, ModelValidationStatus } from '@/types/model/catalog'
import { useModelVersions } from '../modelVersions'
import { modelVersionStatus, usageStatusLabel, validationStatusLabel } from '../modelVersionStatus'

const props = defineProps<{ modelId: number; modelName: string; canManage: boolean }>()
const emit = defineEmits<{ close: []; forbidden: []; changed: [] }>()
const { productionVersionId, changing, changeProduction, versions, showManagement, selectedId, diagnostics, error, loading, retrying, canRetry, needsStatusCheck, refresh, retry, select } =
  useModelVersions(props.modelId, () => props.canManage, () => emit('forbidden'), () => emit('changed'))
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
    :title="`${modelName} · 版本状态`"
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
          label="管理员诊断"
        >
          <template #default="{ row }">
            <el-button
              :disabled="loading || retrying || lockClose"
              @click="select(row.id)"
            >
              {{ selectedId === row.id ? '正在查看' : '查看诊断' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <section
        v-if="showManagement && diagnostics !== null"
        class="version-diagnostics"
      >
        <h3>版本 {{ diagnostics.version }} · {{ modelVersionStatus[diagnostics.status] }}</h3>
        <p v-if="diagnostics.status === 'UPLOADING' && diagnostics.attempts.length === 0">
          模型包已收到，正在排队。轮到后系统会自动开始准备运行环境。
        </p>
        <p v-if="diagnostics.status === 'BUILD_FAILED' || diagnostics.status === 'VALIDATION_FAILED'">
          {{ canRetry && !needsStatusCheck ? '可点“重新验证”再次检查原模型包。' : '暂时无法重新验证，请点“刷新状态”确认。' }}
        </p>
        <p v-if="diagnostics.image_digest !== null">
          已验证镜像：{{ diagnostics.image_digest }}
        </p>
        <details>
          <summary>本版本的文件与校验信息（供排查问题使用）</summary>
          <pre>{{ JSON.stringify(diagnostics.identity, null, 2) }}</pre>
        </details>
        <article
          v-for="attempt in diagnostics.attempts"
          :key="attempt.id"
        >
          <h4>尝试 {{ attempt.id }} · {{ attempt.stage }}</h4>
          <p>开始时间 {{ attempt.started_at }} · {{ attempt.finished_at === null ? '尚未结束' : `结束时间 ${attempt.finished_at}` }}</p>
          <details>
            <summary>查看排查信息</summary>
            <p v-if="attempt.image_digest !== null">
              运行镜像 {{ attempt.image_digest }}
            </p>
            <p
              v-if="attempt.failure !== null"
              class="version-error"
            >
              {{ attempt.failure.code }} · {{ attempt.failure.message }}
            </p>
            <pre v-if="attempt.result !== null">{{ JSON.stringify(attempt.result, null, 2) }}</pre>
            <pre>{{ attempt.logs }}</pre>
          </details>
        </article>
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
.version-error { color: #b42318; }
.version-actions { display: flex; gap: 8px; }
.version-actions .el-button { margin-left: 0; }
.version-diagnostics { margin-top: 20px; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 260px; overflow: auto; background: #f6f8fa; padding: 12px; }
article { border-top: 1px solid #d0d5dd; margin-top: 16px; }
</style>
