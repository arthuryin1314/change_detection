<script setup lang="ts">
import type { ModelDeletionRecordType, ModelDeletionVersionReferences } from '@/types/model'

defineProps<{
  modelName: string
  message: string
  versions: ModelDeletionVersionReferences[]
}>()

const emit = defineEmits<{ close: [] }>()

const recordLabels: Record<ModelDeletionRecordType, string> = {
  identification_history: '地物识别历史',
  classification_comparison_history: '地物分类对比历史',
  binary_change_history: '二值变化检测历史',
  identification_task: '地物识别任务',
  classification_comparison_task: '地物分类对比任务',
  binary_change_task: '二值变化检测任务',
  binary_change_failed: '失败的二值变化检测任务',
  identification_cleanup_pending: '待清理的地物识别任务',
  binary_change_cleanup_pending: '待清理的二值变化检测任务',
  identification_retry: '可重试的地物识别任务',
  version_processing: '版本处理中',
  build_cleanup_pending: '待清理的构建记录',
}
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
    <div class="referenced-versions">
      <section
        v-for="version in versions"
        :key="version.version_id"
        class="referenced-version"
      >
        <h3>版本 {{ version.version }}</h3>
        <div
          v-for="account in version.accounts"
          :key="account.user_id"
          class="reference-group"
        >
          <h4 v-if="account.is_self">
            你
          </h4>
          <h4 v-else>
            {{ account.username }}（<span class="reference-phone">{{ account.phone }}</span>）
          </h4>
          <ul>
            <li
              v-for="record in account.records"
              :key="record.record_type"
            >
              {{ recordLabels[record.record_type] }}：{{ record.count }} 条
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
.deletion-reason { margin-top: 0; }
.referenced-versions {
  max-height: 55vh;
  overflow-y: auto;
  overflow-wrap: anywhere;
}
.referenced-version {
  padding: 12px 0;
  border-top: 1px solid var(--el-border-color-light);
}
.referenced-version h3 { margin: 0 0 8px; }
.reference-group { margin-top: 8px; }
.reference-group h4 { margin: 0; }
.reference-group ul { margin: 4px 0 0; padding-inline-start: 1.25em; }
.reference-phone { white-space: nowrap; }
</style>
