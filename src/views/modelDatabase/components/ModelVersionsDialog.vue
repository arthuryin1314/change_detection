<script setup lang="ts">
import type { ModelVersionStatus } from '@/types/model'
import { useModelVersions } from '../useModelVersions'

const props = defineProps<{ modelId: number; modelName: string; canManage: boolean }>()
const emit = defineEmits<{ close: []; forbidden: [] }>()
const { versions, selectedId, diagnostics, error, loading, retrying, canRetry, refresh, retry, select } =
  useModelVersions(props.modelId, () => props.canManage, () => emit('forbidden'))
const labels: Record<ModelVersionStatus, string> = {
  UPLOADING: '已上传，等待构建', BUILDING: '构建中', VALIDATING: '验证中', AVAILABLE: '技术可用',
  BUILD_FAILED: '构建失败', VALIDATION_FAILED: '验证失败', OFFLINE: '已下线',
}
</script>

<template>
  <el-dialog
    :model-value="true"
    :title="`${modelName} · 版本状态`"
    width="800px"
    @update:model-value="emit('close')"
  >
    <p>上传 → 构建 → 验证 → 技术可用。业务页面是否可调用由该页面支持的模型能力决定。</p>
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
        <el-table-column
          prop="version"
          label="版本"
        />
        <el-table-column label="阶段状态">
          <template #default="{ row }">
            {{ labels[row.status as ModelVersionStatus] }}
          </template>
        </el-table-column>
        <el-table-column
          v-if="canManage"
          label="管理员诊断"
        >
          <template #default="{ row }">
            <el-button
              :disabled="loading || retrying"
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
        <h3>版本 {{ diagnostics.version }}：{{ labels[diagnostics.status] }}</h3>
        <p v-if="diagnostics.attempts.length === 0">
          模型包已接收，等待 Worker 领取构建任务。
        </p>
        <p v-if="diagnostics.image_digest !== null">
          已验证镜像：{{ diagnostics.image_digest }}
        </p>
        <details>
          <summary>不可变资产身份</summary>
          <pre>{{ JSON.stringify(diagnostics.identity, null, 2) }}</pre>
        </details>
        <article
          v-for="attempt in diagnostics.attempts"
          :key="attempt.id"
        >
          <h4>尝试 {{ attempt.id }} · {{ attempt.stage }}</h4>
          <p>开始：{{ attempt.started_at }}；完成：{{ attempt.finished_at === null ? '进行中或等待清理' : attempt.finished_at }}</p>
          <p v-if="attempt.image_digest !== null">
            运行镜像：{{ attempt.image_digest }}
          </p>
          <p
            v-if="attempt.failure !== null"
            role="status"
            class="version-error"
          >
            {{ attempt.failure.code }}：{{ attempt.failure.message }}
          </p>
          <pre v-if="attempt.result !== null">{{ JSON.stringify(attempt.result, null, 2) }}</pre>
          <pre>{{ attempt.logs }}</pre>
        </article>
      </section>
    </div>
    <template #footer>
      <el-button
        :disabled="loading || retrying"
        @click="refresh"
      >
        刷新状态
      </el-button>
      <el-button
        v-if="canRetry"
        type="primary"
        :disabled="loading || retrying"
        :loading="retrying"
        @click="retry"
      >
        重新验证
      </el-button>
      <el-button
        :disabled="false"
        @click="emit('close')"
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
