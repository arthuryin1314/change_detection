<script setup lang="ts" generic="DeleteId extends string | number">
import type { HistoryDeletionExclusion } from '@/types/result/historyDeletion'

defineProps<{
  entries: HistoryDeletionExclusion<DeleteId>[]
  labels: ReadonlyMap<DeleteId, string>
}>()

const reasonText = {
  REFERENCED: '这条识别结果仍用于分类对比，暂时不能删除。',
  CANCELLED_TASK: '请先到“我的任务”移除关联的已取消记录，再删除这条成果。',
  STOPPED_TASK: '请先等关联任务停止，再到“我的任务”移除记录后删除这条成果。',
  NOT_AVAILABLE: '记录已不存在或无法访问。',
} satisfies Record<HistoryDeletionExclusion<DeleteId>['reason'], string>
</script>

<template>
  <ul>
    <li
      v-for="entry in entries"
      :key="entry.result_id"
    >
      {{ labels.get(entry.result_id) }}：{{ reasonText[entry.reason] }}
      <template v-if="entry.references.length > 0">
        请先查看关联的对比记录。
      </template>
      <ul v-if="entry.references.length > 0">
        <li
          v-for="reference in entry.references"
          :key="reference.result_id"
        >
          {{ reference.before_image_name ?? '前期名称未记录' }} → {{ reference.after_image_name ?? '后期名称未记录' }}
          （对比 #{{ reference.result_id }}）
        </li>
      </ul>
    </li>
  </ul>
</template>

<style scoped>
ul {
  padding-inline-start: 1.25em;
  overflow-wrap: anywhere;
}
</style>
