<script setup lang="ts">
import { computed } from 'vue'
import type {
  ModelDeletionAccountScope, ModelDeletionRecordType, ModelDeletionTaskStatus, ModelDeletionVersionReferences,
} from '@/types/model/catalog'

const props = defineProps<{
  modelName: string
  message: string
  versions: ModelDeletionVersionReferences[]
}>()

const emit = defineEmits<{ close: [] }>()

const scopeLabels: Record<ModelDeletionAccountScope, string> = {
  self: '你',
  ordinary_users: '普通用户合计',
  other_admins: '其他管理员合计',
}

const taskStatusLabels: Record<ModelDeletionTaskStatus, string> = {
  QUEUED: '排队中',
  RUNNING: '运行中',
  PROCESSING: '处理中',
  STOPPING: '正在停止',
}

const recordLabels: Record<ModelDeletionRecordType, string> = {
  identification_history: '地物识别历史',
  classification_comparison_history: '地物分类对比历史',
  binary_change_history: '二值变化检测历史',
  identification_task: '地物识别任务',
  classification_comparison_task: '地物分类对比任务',
  binary_change_task: '二值变化检测任务',
  identification_cleanup_pending: '等待清理临时文件的地物识别任务',
  binary_change_cleanup_pending: '等待清理临时文件的二值变化检测任务',
  identification_retry: '可重试的地物识别任务',
  version_processing: '版本处理中',
  build_cleanup_pending: '等待清理临时运行环境的记录',
}
const hasPendingCleanup = computed(() => props.versions.some(version =>
  version.system_records.some(record => record.record_type === 'build_cleanup_pending')
  || version.accounts.some(account => account.records.some(record =>
    record.record_type === 'identification_cleanup_pending' || record.record_type === 'binary_change_cleanup_pending',
  )),
))
</script>

<template>
  <el-dialog
    :model-value="true"
    :title="`无法删除“${modelName}”`"
    width="min(620px, 92vw)"
    :close-on-click-modal="false"
    @update:model-value="emit('close')"
  >
    <p class="deletion-reason">
      {{ message }}
    </p>
    <p v-if="hasPendingCleanup">
      系统还在清理临时文件或运行环境。请稍后再查看关联记录。
    </p>
    <div class="referenced-versions">
      <section
        v-for="version in versions"
        :key="version.version_id"
        class="referenced-version"
      >
        <h3>版本 {{ version.version }}</h3>
        <div
          v-for="account in version.accounts"
          :key="account.scope"
          class="reference-group"
        >
          <h4>{{ scopeLabels[account.scope] }}</h4>
          <ul>
            <li
              v-for="record in account.records"
              :key="`${record.record_type}:${record.status}`"
            >
              {{ recordLabels[record.record_type] }}{{ record.status ? `（${taskStatusLabels[record.status]}）` : '' }}：{{ record.count }} 条
            </li>
          </ul>
        </div>
        <div
          v-if="version.system_records.length > 0"
          class="reference-group"
        >
          <h4>系统状态</h4>
          <ul>
            <li
              v-for="record in version.system_records"
              :key="record.record_type"
            >
              {{ recordLabels[record.record_type] }}：{{ record.count }} 条
            </li>
          </ul>
        </div>
      </section>
    </div>
    <template #footer>
      <el-button @click="emit('close')">
        关闭
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.deletion-reason {
  margin-top: 0;
}

.referenced-versions {
  max-height: 55vh;
  overflow-y: auto;
  overflow-wrap: anywhere;
}

.referenced-version {
  padding: 12px 0;
  border-top: 1px solid var(--el-border-color-light);
}

.referenced-version h3 {
  margin: 0 0 8px;
}

.reference-group {
  margin-top: 8px;
}

.reference-group h4 {
  margin: 0;
}

.reference-group ul {
  margin: 4px 0 0;
  padding-inline-start: 1.25em;
}
</style>
