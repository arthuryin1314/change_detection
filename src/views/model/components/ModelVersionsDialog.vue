<script setup lang="ts">
import type { ModelVersionStatus } from '@/types/model/catalog'
import { useModelVersions } from '../modelVersions'
import { modelVersionStatus } from '../modelVersionStatus'

const props = defineProps<{ modelId: number; modelName: string; canManage: boolean }>()
const emit = defineEmits<{ close: []; forbidden: []; changed: [] }>()
const { productionVersionId, changing, changeProduction, versions, selectedId, diagnostics, error, loading, retrying, canRetry, needsStatusCheck, refresh, retry, select } =
  useModelVersions(props.modelId, () => props.canManage, () => emit('forbidden'), () => emit('changed'))

function beforeClose(done: () => void): void {
  if (!changing.value) done()
}
</script>

<template>
  <el-dialog
    :model-value="true"
    :title="`${modelName} · 版本状态`"
    width="800px"
    :show-close="!changing"
    :close-on-click-modal="!changing"
    :close-on-press-escape="!changing"
    :before-close="beforeClose"
    @update:model-value="!changing && emit('close')"
  >
    <p>系统会先准备运行环境，再验证模型。通过后，可在模型仓库的“业务能力”栏查看支持的任务。</p>
    <p>新任务使用生产版本。下线的版本不再接收新任务。切换或下线均不影响已提交的任务和历史结果。</p>
    <p
      v-if="error !== null"
      role="alert"
      class="version-error"
    >
      {{ error }}
    </p>
    <div v-loading="loading">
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
              生产版本
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="阶段状态">
          <template #default="{ row }">
            {{ modelVersionStatus[row.status as ModelVersionStatus] }}
          </template>
        </el-table-column>
        <el-table-column
          v-if="canManage"
          label="生产管理"
          width="240"
        >
          <template #default="{ row }">
            <template v-if="row.status === 'AVAILABLE'">
              <el-button
                v-if="row.id !== productionVersionId"
                :disabled="loading || retrying || changing || needsStatusCheck"
                @click="changeProduction(row, 'production')"
              >
                设为生产版本
              </el-button>
              <el-button
                :disabled="loading || retrying || changing || needsStatusCheck"
                @click="changeProduction(row, 'offline')"
              >
                下线版本
              </el-button>
            </template>
          </template>
        </el-table-column>
        <el-table-column
          v-if="canManage"
          label="管理员诊断"
        >
          <template #default="{ row }">
            <el-button
              :disabled="loading || retrying || changing"
              @click="select(row.id)"
            >
              {{ selectedId === row.id ? '当前版本' : '查看诊断' }}
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <section
        v-if="canManage && diagnostics !== null"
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
        :disabled="loading || retrying || changing"
        @click="refresh"
      >
        刷新状态
      </el-button>
      <el-button
        v-if="canRetry"
        type="primary"
        :disabled="loading || retrying || changing || needsStatusCheck"
        :loading="retrying"
        @click="retry"
      >
        重新验证
      </el-button>
      <el-button
        :disabled="changing"
        @click="!changing && emit('close')"
      >
        关闭
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.version-error { color: #b42318; }
.version-diagnostics { margin-top: 20px; }
pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 260px; overflow: auto; background: #f6f8fa; padding: 12px; }
article { border-top: 1px solid #d0d5dd; margin-top: 16px; }
</style>
